package com.example.aiworkflow.workflow.application;

import com.example.aiworkflow.audit.application.AuditService;
import com.example.aiworkflow.common.problem.ProblemError;
import com.example.aiworkflow.common.problem.ProblemException;
import com.example.aiworkflow.project.application.ProjectService;
import com.example.aiworkflow.project.persistence.ProjectEntity;
import com.example.aiworkflow.workflow.api.WorkflowDtos.ChatMessageDto;
import com.example.aiworkflow.workflow.api.WorkflowDtos.GenerateWorkflowRequest;
import com.example.aiworkflow.workflow.api.WorkflowDtos.GenerateWorkflowResponse;
import com.example.aiworkflow.workflow.application.ExecutionEngineClient.GenerateEngineRequest;
import com.example.aiworkflow.workflow.application.ExecutionEngineClient.GenerateEngineResponse;
import com.example.aiworkflow.workflow.persistence.WorkflowEntity;
import com.example.aiworkflow.workflow.persistence.WorkflowRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * Orchestrates conversational AI workflow generation with authoritative validation and self-healing repair retries.
 */
@Service
public class WorkflowAiService {

    public static final int MAX_REPAIR_ATTEMPTS = 3;

    private final ProjectService projects;
    private final WorkflowRepository workflows;
    private final WorkflowValidationService validationService;
    private final ExecutionEngineClient executionEngineClient;
    private final AuditService audit;

    public WorkflowAiService(
            ProjectService projects,
            WorkflowRepository workflows,
            WorkflowValidationService validationService,
            ExecutionEngineClient executionEngineClient,
            AuditService audit) {
        this.projects = projects;
        this.workflows = workflows;
        this.validationService = validationService;
        this.executionEngineClient = executionEngineClient;
        this.audit = audit;
    }

    public GenerateWorkflowResponse generate(
            UUID userId, UUID projectId, UUID workflowId, GenerateWorkflowRequest request) {
        ProjectEntity project = projects.requireMember(userId, projectId);
        WorkflowEntity workflow = workflows
                .findByIdAndProjectId(workflowId, projectId)
                .orElseThrow(() -> new ProblemException(
                        HttpStatus.NOT_FOUND, "WORKFLOW_NOT_FOUND", "Workflow not found"));

        List<ChatMessageDto> history = request.history() == null ? List.of() : request.history();
        JsonNode currentDefinition = request.currentDefinition();
        List<Map<String, Object>> repairErrors = null;
        GenerateEngineResponse lastResponse = null;
        List<ProblemError> lastValidationErrors = List.of();
        int maxTotalAttempts = MAX_REPAIR_ATTEMPTS + 1;
        int attempts = 0;

        for (int attempt = 1; attempt <= maxTotalAttempts; attempt++) {
            attempts = attempt;
            GenerateEngineResponse engineResponse = executionEngineClient.generateWorkflow(
                    new GenerateEngineRequest(
                            request.message(),
                            workflowId,
                            workflow.getName(),
                            history,
                            blankToNull(request.provider()),
                            blankToNull(request.model()),
                            currentDefinition,
                            repairErrors));
            lastResponse = engineResponse;

            JsonNode definition = engineResponse.definition();
            if (definition == null || definition.isNull()) {
                recordAudit(userId, project.getWorkspaceId(), projectId, workflowId, attempts, false, false);
                return new GenerateWorkflowResponse(
                        engineResponse.reply(),
                        nullToEmpty(engineResponse.summary()),
                        engineResponse.stages() == null ? List.of() : engineResponse.stages(),
                        null,
                        false,
                        false,
                        List.of(),
                        attempts,
                        engineResponse.provider(),
                        engineResponse.model());
            }

            if (definition instanceof ObjectNode obj) {
                obj.put("workflow_id", workflowId.toString());
            }

            List<ProblemError> errors = validationService.validate(definition);
            lastValidationErrors = errors;
            currentDefinition = definition;

            if (errors.isEmpty()) {
                recordAudit(userId, project.getWorkspaceId(), projectId, workflowId, attempts, true, true);
                return new GenerateWorkflowResponse(
                        engineResponse.reply(),
                        nullToEmpty(engineResponse.summary()),
                        engineResponse.stages() == null ? List.of() : engineResponse.stages(),
                        definition,
                        true,
                        true,
                        List.of(),
                        attempts,
                        engineResponse.provider(),
                        engineResponse.model());
            }

            repairErrors = toRepairErrorMaps(errors);
        }

        recordAudit(userId, project.getWorkspaceId(), projectId, workflowId, attempts, true, false);
        return new GenerateWorkflowResponse(
                lastResponse.reply(),
                nullToEmpty(lastResponse.summary()),
                lastResponse.stages() == null ? List.of() : lastResponse.stages(),
                currentDefinition,
                true,
                false,
                new ArrayList<>(lastValidationErrors),
                attempts,
                lastResponse.provider(),
                lastResponse.model());
    }

    private void recordAudit(
            UUID userId,
            UUID workspaceId,
            UUID projectId,
            UUID workflowId,
            int attempts,
            boolean hasGraph,
            boolean valid) {
        String details = String.format(
                "{\"attempts\":%d,\"hasGraph\":%s,\"valid\":%s}", attempts, hasGraph, valid);
        audit.record(userId, workspaceId, projectId, "workflow.ai_generate", "workflow", workflowId, details);
    }

    private static List<Map<String, Object>> toRepairErrorMaps(List<ProblemError> errors) {
        List<Map<String, Object>> mapped = new ArrayList<>(errors.size());
        for (ProblemError err : errors) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("code", err.code());
            item.put("message", err.message());
            if (err.nodeId() != null) {
                item.put("nodeId", err.nodeId().toString());
            }
            if (err.edgeId() != null) {
                item.put("edgeId", err.edgeId().toString());
            }
            if (err.path() != null) {
                item.put("path", err.path());
            }
            mapped.add(item);
        }
        return mapped;
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private static String nullToEmpty(String value) {
        return value == null ? "" : value;
    }
}
