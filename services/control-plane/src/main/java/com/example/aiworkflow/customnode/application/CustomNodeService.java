package com.example.aiworkflow.customnode.application;

import com.example.aiworkflow.audit.application.AuditService;
import com.example.aiworkflow.catalog.ContractsPaths;
import com.example.aiworkflow.common.problem.ProblemException;
import com.example.aiworkflow.customnode.api.CustomNodeDtos.CreateCustomNodeRequest;
import com.example.aiworkflow.customnode.api.CustomNodeDtos.CustomNodeResponse;
import com.example.aiworkflow.customnode.api.CustomNodeDtos.HttpConnectorSpec;
import com.example.aiworkflow.customnode.persistence.CustomNodeEntity;
import com.example.aiworkflow.customnode.persistence.CustomNodeRepository;
import com.example.aiworkflow.project.application.ProjectService;
import com.example.aiworkflow.project.persistence.ProjectEntity;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.networknt.schema.JsonSchema;
import com.networknt.schema.JsonSchemaFactory;
import com.networknt.schema.SchemaLocation;
import com.networknt.schema.ValidationMessage;
import java.net.InetAddress;
import java.net.URI;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Manages declarative, contract-validated custom HTTP connector nodes.
 * Zero arbitrary code execution: connectors compile to hardened action.http-request@1
 * nodes on the canvas and execute through SafeHttpClient + CredentialService.
 */
@Service
public class CustomNodeService {

    private static final Set<String> ALLOWED_METHODS = Set.of("GET", "POST", "PUT", "PATCH", "DELETE");
    private static final Set<String> ALLOWED_VISIBILITIES = Set.of("PRIVATE", "WORKSPACE", "PUBLIC_CATALOG");

    private final CustomNodeRepository repository;
    private final ProjectService projects;
    private final ContractsPaths contractsPaths;
    private final JsonSchemaFactory schemaFactory;
    private final AuditService audit;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public CustomNodeService(
            CustomNodeRepository repository,
            ProjectService projects,
            ContractsPaths contractsPaths,
            JsonSchemaFactory schemaFactory,
            AuditService audit,
            ObjectMapper objectMapper,
            Clock clock) {
        this.repository = repository;
        this.projects = projects;
        this.contractsPaths = contractsPaths;
        this.schemaFactory = schemaFactory;
        this.audit = audit;
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public List<CustomNodeResponse> list(UUID userId, UUID projectId) {
        ProjectEntity project = projects.requireMember(userId, projectId);
        return repository.findVisibleForProject(projectId, project.getWorkspaceId()).stream()
                .map(row -> toResponse(row, projectId))
                .toList();
    }

    @Transactional
    public CustomNodeResponse create(UUID userId, UUID projectId, CreateCustomNodeRequest request) {
        ProjectEntity project = projects.requireMember(userId, projectId);
        HttpConnectorSpec spec = request.connector();
        String method = spec.method().trim().toUpperCase(Locale.ROOT);
        if (!ALLOWED_METHODS.contains(method)) {
            throw new ProblemException(HttpStatus.BAD_REQUEST, "INVALID_METHOD", "Unsupported HTTP method");
        }
        String urlTemplate = spec.urlTemplate().trim();
        validateConnectorUrl(urlTemplate);

        String visibility = request.visibility() == null || request.visibility().isBlank()
                ? "PRIVATE"
                : request.visibility().trim().toUpperCase(Locale.ROOT);
        if (!ALLOWED_VISIBILITIES.contains(visibility)) {
            throw new ProblemException(HttpStatus.BAD_REQUEST, "INVALID_VISIBILITY", "Visibility must be PRIVATE, WORKSPACE, or PUBLIC_CATALOG");
        }

        String category = request.category() == null || request.category().isBlank()
                ? "action"
                : request.category().trim().toLowerCase(Locale.ROOT);
        String slug = toSlug(request.displayName());
        String nodeType = "custom." + slug + "@1";
        if (repository.existsByProjectIdAndNodeType(projectId, nodeType)) {
            nodeType = "custom." + slug + "-" + UUID.randomUUID().toString().substring(0, 6) + "@1";
        }

        ObjectNode manifest = request.manifestOverride() instanceof ObjectNode override
                ? override.deepCopy()
                : buildManifest(nodeType, request.displayName().trim(), request.description(), category, spec);
        validateManifest(manifest);

        ObjectNode storedSpec = objectMapper.createObjectNode();
        storedSpec.put("method", method);
        storedSpec.put("url_template", urlTemplate);
        int timeoutSeconds = clamp(spec.timeoutSeconds(), 30, 1, 300);
        int maxBytes = clamp(spec.maxResponseBytes(), 1_048_576, 1, 10_485_760);
        int maxRedirects = clamp(spec.maxRedirects(), 2, 0, 10);
        storedSpec.put("timeout_seconds", timeoutSeconds);
        storedSpec.put("max_response_bytes", maxBytes);
        storedSpec.put("max_redirects", maxRedirects);
        storedSpec.put("requires_header_auth", spec.requiresHeaderAuth());
        if (spec.headerAllowlist() != null && !spec.headerAllowlist().isEmpty()) {
            ArrayNode allow = storedSpec.putArray("header_allowlist");
            spec.headerAllowlist().stream()
                    .filter(h -> h != null && !h.isBlank())
                    .map(String::trim)
                    .forEach(allow::add);
        }

        Instant now = clock.instant();
        CustomNodeEntity entity = new CustomNodeEntity();
        entity.setId(UUID.randomUUID());
        entity.setWorkspaceId(project.getWorkspaceId());
        entity.setProjectId(projectId);
        entity.setNodeType(nodeType);
        entity.setDisplayName(request.displayName().trim());
        entity.setDescription(request.description() == null ? "" : request.description().trim());
        entity.setCategory(category);
        entity.setVisibility(visibility);
        entity.setManifestJson(manifest.toString());
        entity.setConnectorSpecJson(storedSpec.toString());
        entity.setCreatedBy(userId);
        entity.setCreatedAt(now);
        entity.setUpdatedAt(now);
        repository.save(entity);

        audit.record(
                userId,
                project.getWorkspaceId(),
                projectId,
                "custom_node.create",
                "custom_node",
                entity.getId(),
                objectMapper.createObjectNode().put("nodeType", nodeType).put("visibility", visibility).toString());
        return toResponse(entity, projectId);
    }

    @Transactional
    public CustomNodeResponse updateVisibility(UUID userId, UUID projectId, UUID customNodeId, String visibility) {
        projects.requireMember(userId, projectId);
        CustomNodeEntity entity = repository
                .findByIdAndProjectId(customNodeId, projectId)
                .orElseThrow(() -> new ProblemException(HttpStatus.NOT_FOUND, "CUSTOM_NODE_NOT_FOUND", "Custom node not found"));
        String normalized = visibility == null ? "" : visibility.trim().toUpperCase(Locale.ROOT);
        if (!ALLOWED_VISIBILITIES.contains(normalized)) {
            throw new ProblemException(HttpStatus.BAD_REQUEST, "INVALID_VISIBILITY", "Visibility must be PRIVATE, WORKSPACE, or PUBLIC_CATALOG");
        }
        entity.setVisibility(normalized);
        entity.setUpdatedAt(clock.instant());
        repository.save(entity);
        return toResponse(entity, projectId);
    }

    @Transactional
    public void delete(UUID userId, UUID projectId, UUID customNodeId) {
        projects.requireMember(userId, projectId);
        CustomNodeEntity entity = repository
                .findByIdAndProjectId(customNodeId, projectId)
                .orElseThrow(() -> new ProblemException(HttpStatus.NOT_FOUND, "CUSTOM_NODE_NOT_FOUND", "Custom node not found"));
        repository.delete(entity);
    }

    static String toSlug(String raw) {
        String slug = raw.toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9]+", "-")
                .replaceAll("^-+|-+$", "");
        if (slug.isBlank()) {
            return "connector";
        }
        return slug.length() > 40 ? slug.substring(0, 40) : slug;
    }

    static void validateConnectorUrl(String urlTemplate) {
        // Allow template placeholders such as {{token}} in path/query while still validating scheme/host.
        String sample = urlTemplate.replaceAll("\\{\\{[^}]+}}", "placeholder");
        URI uri;
        try {
            uri = URI.create(sample);
        } catch (IllegalArgumentException ex) {
            throw new ProblemException(HttpStatus.BAD_REQUEST, "INVALID_CONNECTOR_URL", "URL template is malformed");
        }
        String scheme = uri.getScheme();
        if (scheme == null || (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme))) {
            throw new ProblemException(HttpStatus.BAD_REQUEST, "INVALID_CONNECTOR_URL", "Connector URL must use http or https");
        }
        if (uri.getUserInfo() != null) {
            throw new ProblemException(HttpStatus.BAD_REQUEST, "INVALID_CONNECTOR_URL", "Userinfo in connector URL is not permitted");
        }
        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw new ProblemException(HttpStatus.BAD_REQUEST, "INVALID_CONNECTOR_URL", "Connector URL must include a hostname");
        }
        String lower = host.toLowerCase(Locale.ROOT);
        if (lower.equals("localhost") || lower.endsWith(".local")) {
            throw new ProblemException(HttpStatus.BAD_REQUEST, "INVALID_CONNECTOR_URL", "Local/private hosts are not allowed");
        }
        // Check literal IP addresses without triggering external DNS lookups during authoring.
        if (lower.matches("^[0-9.]+$") || lower.contains(":")) {
            try {
                InetAddress addr = InetAddress.getByName(lower);
                if (addr.isLoopbackAddress() || addr.isSiteLocalAddress() || addr.isLinkLocalAddress() || addr.isAnyLocalAddress()) {
                    throw new ProblemException(HttpStatus.BAD_REQUEST, "INVALID_CONNECTOR_URL", "Private/loopback IP addresses are not allowed");
                }
            } catch (ProblemException ex) {
                throw ex;
            } catch (Exception ignored) {
                throw new ProblemException(HttpStatus.BAD_REQUEST, "INVALID_CONNECTOR_URL", "Invalid host IP address");
            }
        }
    }

    private ObjectNode buildManifest(
            String nodeType, String displayName, String description, String category, HttpConnectorSpec spec) {
        ObjectNode manifest = objectMapper.createObjectNode();
        manifest.put("type", nodeType);
        manifest.put("display_name", displayName);
        manifest.put("description", description == null || description.isBlank() ? displayName : description.trim());
        manifest.put("category", category);
        manifest.put("execution_owner", "execution-engine");

        ArrayNode inputs = manifest.putArray("inputs");
        ObjectNode bodyInput = inputs.addObject();
        bodyInput.put("name", "body");
        bodyInput.put("direction", "input");
        bodyInput.put("required", false);
        bodyInput.put("cardinality", "optional");
        bodyInput.putObject("schema").put("type", "object");

        ArrayNode outputs = manifest.putArray("outputs");
        ObjectNode respOut = outputs.addObject();
        respOut.put("name", "response");
        respOut.put("direction", "output");
        respOut.put("required", true);
        respOut.put("cardinality", "single");
        ObjectNode outSchema = respOut.putObject("schema");
        outSchema.put("type", "object");
        outSchema.putArray("required").add("status_code");
        outSchema.putObject("properties").putObject("status_code").put("type", "integer");

        ObjectNode cfg = manifest.putObject("config_schema");
        cfg.put("type", "object");
        cfg.put("additionalProperties", true);

        ArrayNode creds = manifest.putArray("credential_slots");
        if (spec.requiresHeaderAuth()) {
            ObjectNode slot = creds.addObject();
            slot.put("name", "header_auth");
            slot.put("credential_type", "http_header_auth");
            slot.put("required", false);
        }
        manifest.putArray("resource_slots");

        ObjectNode caps = manifest.putObject("capabilities");
        caps.put("retryable", false);
        caps.put("cancellable", true);
        caps.put("side_effecting", true);
        caps.put("execution_mode", "inline");
        caps.put("emits_progress", false);
        caps.put("resumable", false);

        ObjectNode ui = manifest.putObject("ui");
        ui.put("icon", "globe");
        ui.put("color_token", category);
        ui.put("inspector", "http-request");
        return manifest;
    }

    private void validateManifest(JsonNode manifest) {
        JsonSchema schema = schemaFactory.getSchema(
                SchemaLocation.of(contractsPaths.manifestSchema().toUri().toString()));
        Set<ValidationMessage> errors = schema.validate(manifest);
        if (!errors.isEmpty()) {
            throw new ProblemException(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "INVALID_NODE_MANIFEST",
                    "Custom node manifest failed schema validation: " + errors.iterator().next().getMessage());
        }
    }

    private CustomNodeResponse toResponse(CustomNodeEntity row, UUID currentProjectId) {
        return new CustomNodeResponse(
                row.getId(),
                row.getProjectId(),
                row.getWorkspaceId(),
                row.getNodeType(),
                row.getDisplayName(),
                row.getDescription(),
                row.getCategory(),
                row.getVisibility(),
                parseQuiet(row.getManifestJson()),
                parseQuiet(row.getConnectorSpecJson()),
                currentProjectId.equals(row.getProjectId()),
                row.getCreatedAt(),
                row.getUpdatedAt());
    }

    private JsonNode parseQuiet(String json) {
        try {
            return objectMapper.readTree(json);
        } catch (Exception ex) {
            return objectMapper.createObjectNode();
        }
    }

    private static int clamp(Integer val, int defaultVal, int min, int max) {
        int raw = val == null ? defaultVal : val;
        return Math.max(min, Math.min(max, raw));
    }
}
