package com.example.aiworkflow.customnode.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.example.aiworkflow.audit.application.AuditService;
import com.example.aiworkflow.catalog.ContractsPaths;
import com.example.aiworkflow.catalog.JsonSchemaFactoryConfig;
import com.example.aiworkflow.common.problem.ProblemException;
import com.example.aiworkflow.customnode.api.CustomNodeDtos.CreateCustomNodeRequest;
import com.example.aiworkflow.customnode.api.CustomNodeDtos.CustomNodeResponse;
import com.example.aiworkflow.customnode.api.CustomNodeDtos.HttpConnectorSpec;
import com.example.aiworkflow.customnode.persistence.CustomNodeEntity;
import com.example.aiworkflow.customnode.persistence.CustomNodeRepository;
import com.example.aiworkflow.project.application.ProjectService;
import com.example.aiworkflow.project.persistence.ProjectEntity;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class CustomNodeServiceTest {

    private CustomNodeRepository repository;
    private ProjectService projects;
    private AuditService audit;
    private ObjectMapper objectMapper;
    private CustomNodeService service;
    private UUID userId;
    private UUID projectId;
    private UUID workspaceId;

    @BeforeEach
    void setup() {
        Path contractsRoot = Path.of(System.getProperty("user.dir")).resolve("../../contracts").normalize();
        if (!Files.isDirectory(contractsRoot.resolve("nodes"))) {
            contractsRoot = Path.of("contracts").toAbsolutePath().normalize();
        }
        ContractsPaths paths = mock(ContractsPaths.class);
        when(paths.root()).thenReturn(contractsRoot);
        when(paths.manifestSchema()).thenReturn(contractsRoot.resolve("nodes").resolve("manifest.schema.json"));

        repository = mock(CustomNodeRepository.class);
        projects = mock(ProjectService.class);
        audit = mock(AuditService.class);
        objectMapper = new ObjectMapper();
        Clock clock = Clock.fixed(Instant.parse("2026-12-24T12:00:00Z"), ZoneOffset.UTC);

        service = new CustomNodeService(
                repository,
                projects,
                paths,
                JsonSchemaFactoryConfig.create(paths),
                audit,
                objectMapper,
                clock);

        userId = UUID.randomUUID();
        projectId = UUID.randomUUID();
        workspaceId = UUID.randomUUID();
        ProjectEntity project = mock(ProjectEntity.class);
        when(project.getWorkspaceId()).thenReturn(workspaceId);
        when(projects.requireMember(userId, projectId)).thenReturn(project);
        when(repository.existsByProjectIdAndNodeType(any(), any())).thenReturn(false);
        when(repository.save(any(CustomNodeEntity.class))).thenAnswer(inv -> inv.getArgument(0));
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "file:///etc/passwd",
        "https://user:pass@api.example.com/v1",
        "http://localhost:8080/hook",
        "http://127.0.0.1/hook",
        "http://169.254.169.254/latest/meta-data",
        "http://10.0.0.1/internal",
        "http://[::1]/hook"
    })
    void validateConnectorUrl_rejectsUnsafeTargets(String url) {
        assertThatThrownBy(() -> CustomNodeService.validateConnectorUrl(url))
                .isInstanceOf(ProblemException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "https://api.notion.com/v1/pages",
        "https://api.telegram.org/bot{{bot_token}}/sendMessage",
        "https://api.github.com/repos/{{owner}}/{{repo}}/issues"
    })
    void validateConnectorUrl_acceptsPublicHttpsTemplates(String url) {
        CustomNodeService.validateConnectorUrl(url);
    }

    @Test
    void toSlug_normalizesDisplayNames() {
        assertThat(CustomNodeService.toSlug("Notion Create Page!")).isEqualTo("notion-create-page");
        assertThat(CustomNodeService.toSlug("   ")).isEqualTo("connector");
        assertThat(CustomNodeService.toSlug("a".repeat(60))).hasSize(40);
    }

    @Test
    void create_validatesGeneratedManifestAgainstSchemaAndPersists() {
        CreateCustomNodeRequest request = new CreateCustomNodeRequest(
                "Notion Create Page",
                "Create a page in Notion",
                "action",
                "WORKSPACE",
                new HttpConnectorSpec(
                        "POST",
                        "https://api.notion.com/v1/pages",
                        List.of("Authorization", "Notion-Version", "Content-Type"),
                        30,
                        1_048_576,
                        2,
                        true),
                null);

        CustomNodeResponse response = service.create(userId, projectId, request);

        assertThat(response.nodeType()).isEqualTo("custom.notion-create-page@1");
        assertThat(response.visibility()).isEqualTo("WORKSPACE");
        assertThat(response.ownedByProject()).isTrue();
        assertThat(response.manifest().get("type").asText()).isEqualTo("custom.notion-create-page@1");
        assertThat(response.manifest().get("credential_slots")).hasSize(1);
        assertThat(response.connectorSpec().get("url_template").asText()).isEqualTo("https://api.notion.com/v1/pages");
        verify(repository).save(any(CustomNodeEntity.class));
        verify(audit).record(any(), any(), any(), any(), any(), any(), any());
    }

    @Test
    void create_rejectsInvalidManifestOverride() {
        ObjectNode badManifest = objectMapper.createObjectNode().put("type", "bad");
        CreateCustomNodeRequest request = new CreateCustomNodeRequest(
                "Bad Connector",
                "Broken manifest",
                "action",
                "PRIVATE",
                new HttpConnectorSpec("POST", "https://api.example.com/hook", List.of(), 15, 65536, 0, false),
                badManifest);

        assertThatThrownBy(() -> service.create(userId, projectId, request))
                .isInstanceOf(ProblemException.class);
    }
}
