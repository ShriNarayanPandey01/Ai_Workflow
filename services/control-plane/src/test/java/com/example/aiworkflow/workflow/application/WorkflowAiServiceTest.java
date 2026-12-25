package com.example.aiworkflow.workflow.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.example.aiworkflow.audit.application.AuditService;
import com.example.aiworkflow.common.problem.ProblemError;
import com.example.aiworkflow.project.application.ProjectService;
import com.example.aiworkflow.project.persistence.ProjectEntity;
import com.example.aiworkflow.workflow.api.WorkflowDtos.GenerateWorkflowRequest;
import com.example.aiworkflow.workflow.api.WorkflowDtos.GenerateWorkflowResponse;
import com.example.aiworkflow.workflow.application.ExecutionEngineClient.GenerateEngineRequest;
import com.example.aiworkflow.workflow.application.ExecutionEngineClient.GenerateEngineResponse;
import com.example.aiworkflow.workflow.persistence.WorkflowEntity;
import com.example.aiworkflow.workflow.persistence.WorkflowRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

class WorkflowAiServiceTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private ProjectService projects;
    private WorkflowRepository workflows;
    private WorkflowValidationService validationService;
    private ExecutionEngineClient engineClient;
    private AuditService audit;
    private WorkflowAiService service;

    private UUID userId;
    private UUID projectId;
    private UUID workflowId;

    @BeforeEach
    void setUp() {
        projects = mock(ProjectService.class);
        workflows = mock(WorkflowRepository.class);
        validationService = mock(WorkflowValidationService.class);
        engineClient = mock(ExecutionEngineClient.class);
        audit = mock(AuditService.class);
        service = new WorkflowAiService(projects, workflows, validationService, engineClient, audit);

        userId = UUID.randomUUID();
        projectId = UUID.randomUUID();
        workflowId = UUID.randomUUID();

        ProjectEntity project = new ProjectEntity();
        project.setId(projectId);
        project.setWorkspaceId(UUID.randomUUID());
        when(projects.requireMember(userId, projectId)).thenReturn(project);

        WorkflowEntity wf = new WorkflowEntity();
        wf.setId(workflowId);
        wf.setProjectId(projectId);
        wf.setName("YouTube Ideas");
        when(workflows.findByIdAndProjectId(workflowId, projectId)).thenReturn(Optional.of(wf));
    }

    private ObjectNode sampleDef() {
        ObjectNode node = objectMapper.createObjectNode();
        node.put("schema_version", "1.0");
        node.putArray("nodes");
        node.putArray("edges");
        return node;
    }

    @Test
    void returnsValidGraphOnFirstAttempt() {
        ObjectNode def = sampleDef();
        when(engineClient.generateWorkflow(any()))
                .thenReturn(new GenerateEngineResponse("Built it!", "Simple flow", List.of("Input", "Output"), def, "gemini", "gemini-3.5-flash", Map.of()));
        when(validationService.validate(any())).thenReturn(List.of());

        GenerateWorkflowResponse res = service.generate(
                userId, projectId, workflowId, new GenerateWorkflowRequest("Build echo", List.of(), null, null, null));

        assertThat(res.hasGraph()).isTrue();
        assertThat(res.valid()).isTrue();
        assertThat(res.attempts()).isEqualTo(1);
        assertThat(res.errors()).isEmpty();
        assertThat(res.definition().path("workflow_id").asText()).isEqualTo(workflowId.toString());
        verify(engineClient, times(1)).generateWorkflow(any());
    }

    @Test
    void autoRepairsInvalidGraphOnSecondAttempt() {
        ObjectNode badDef = sampleDef();
        ObjectNode fixedDef = sampleDef();
        when(engineClient.generateWorkflow(any()))
                .thenReturn(new GenerateEngineResponse("Draft 1", "Summary", List.of("S1"), badDef, "gemini", "gemini-3.5-flash", Map.of()))
                .thenReturn(new GenerateEngineResponse("Fixed!", "Summary", List.of("S1"), fixedDef, "gemini", "gemini-3.5-flash", Map.of()));
        when(validationService.validate(any()))
                .thenReturn(List.of(ProblemError.of("LOOP_UNBOUNDED", "control.loop@1 requires max_iterations >= 1")))
                .thenReturn(List.of());

        GenerateWorkflowResponse res = service.generate(
                userId, projectId, workflowId, new GenerateWorkflowRequest("Add loop", List.of(), "gemini", null, null));

        assertThat(res.valid()).isTrue();
        assertThat(res.attempts()).isEqualTo(2);
        ArgumentCaptor<GenerateEngineRequest> captor = ArgumentCaptor.forClass(GenerateEngineRequest.class);
        verify(engineClient, times(2)).generateWorkflow(captor.capture());
        assertThat(captor.getAllValues().get(1).validationErrors()).hasSize(1);
        assertThat(captor.getAllValues().get(1).validationErrors().getFirst().get("code")).isEqualTo("LOOP_UNBOUNDED");
    }

    @Test
    void stopsAfterMaxRepairAttemptsAndReturnsInvalidWithErrors() {
        when(engineClient.generateWorkflow(any()))
                .thenReturn(new GenerateEngineResponse("Still broken", "Summary", List.of(), sampleDef(), "gemini", "gemini-3.5-flash", Map.of()));
        when(validationService.validate(any()))
                .thenReturn(List.of(ProblemError.of("SCHEMA_INVALID", "Bad schema")));

        GenerateWorkflowResponse res = service.generate(
                userId, projectId, workflowId, new GenerateWorkflowRequest("Impossible flow", List.of(), null, null, null));

        assertThat(res.hasGraph()).isTrue();
        assertThat(res.valid()).isFalse();
        assertThat(res.attempts()).isEqualTo(WorkflowAiService.MAX_REPAIR_ATTEMPTS + 1);
        assertThat(res.errors()).hasSize(1);
        verify(engineClient, times(4)).generateWorkflow(any());
    }

    @Test
    void returnsConversationalReplyWithoutValidationWhenDefinitionIsNull() {
        when(engineClient.generateWorkflow(any()))
                .thenReturn(new GenerateEngineResponse("What topic should we cover?", "", List.of(), null, "gemini", "gemini-3.5-flash", Map.of()));

        GenerateWorkflowResponse res = service.generate(
                userId, projectId, workflowId, new GenerateWorkflowRequest("Hi!", List.of(), null, null, null));

        assertThat(res.hasGraph()).isFalse();
        assertThat(res.valid()).isFalse();
        assertThat(res.definition()).isNull();
        assertThat(res.reply()).isEqualTo("What topic should we cover?");
        verify(validationService, times(0)).validate(any());
    }
}
