package com.example.aiworkflow.execution.api;

import com.example.aiworkflow.common.pagination.CursorPage;
import com.example.aiworkflow.execution.application.ExecutionService;
import com.example.aiworkflow.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * REST endpoints for starting, listing, inspecting, cancelling, and streaming events for workflow executions.
 */
@RestController
public class ExecutionController {

    private final ExecutionService executions;
    private final CurrentUser currentUser;

    public ExecutionController(ExecutionService executions, CurrentUser currentUser) {
        this.executions = executions;
        this.currentUser = currentUser;
    }

    /**
     * Starts a new execution run for a published workflow version and enqueues its start command.
     *
     * @param projectId unique identifier of the project
     * @param workflowId unique identifier of the workflow to execute
     * @param request execution parameters including optional version and input payload
     * @return accepted execution metadata including the newly created run ID
     */
    @PostMapping("/api/v1/projects/{projectId}/workflows/{workflowId}/executions")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public ExecutionDtos.StartExecutionResponse start(
            @PathVariable UUID projectId,
            @PathVariable UUID workflowId,
            @Valid @RequestBody ExecutionDtos.StartExecutionRequest request) {
        return executions.start(currentUser.requireUserId(), projectId, workflowId, request);
    }

    /**
     * Lists workflow execution runs within a project using cursor-based pagination.
     *
     * @param projectId unique identifier of the project
     * @param cursor opaque pagination cursor from a previous page, or {@code null} for the first page
     * @param limit maximum number of execution summaries to return
     * @return paginated list of execution summaries
     */
    @GetMapping("/api/v1/projects/{projectId}/executions")
    public CursorPage<ExecutionDtos.ExecutionSummary> list(
            @PathVariable UUID projectId,
            @RequestParam(required = false) String cursor,
            @RequestParam(defaultValue = "20") int limit) {
        return executions.list(currentUser.requireUserId(), projectId, cursor, limit);
    }

    /**
     * Retrieves detailed status, node states, and outputs for a specific execution run.
     *
     * @param projectId unique identifier of the project
     * @param runId unique identifier of the execution run
     * @return detailed execution view
     */
    @GetMapping("/api/v1/projects/{projectId}/executions/{runId}")
    public ExecutionDtos.ExecutionDetail get(@PathVariable UUID projectId, @PathVariable UUID runId) {
        return executions.get(currentUser.requireUserId(), projectId, runId);
    }

    /**
     * Requests cancellation of an in-progress execution run and dispatches a cancel command.
     *
     * @param projectId unique identifier of the project
     * @param runId unique identifier of the execution run to cancel
     * @return updated execution summary reflecting cancellation state
     */
    @PostMapping("/api/v1/projects/{projectId}/executions/{runId}/cancel")
    public ExecutionDtos.ExecutionSummary cancel(@PathVariable UUID projectId, @PathVariable UUID runId) {
        return executions.cancel(currentUser.requireUserId(), projectId, runId);
    }

    @PostMapping("/api/v1/projects/{projectId}/executions/{runId}/pause")
    public ExecutionDtos.ExecutionSummary pause(@PathVariable UUID projectId, @PathVariable UUID runId) {
        return executions.pause(currentUser.requireUserId(), projectId, runId);
    }

    @PostMapping("/api/v1/projects/{projectId}/executions/{runId}/unpause")
    public ExecutionDtos.ExecutionSummary unpause(@PathVariable UUID projectId, @PathVariable UUID runId) {
        return executions.unpause(currentUser.requireUserId(), projectId, runId);
    }

    @PostMapping("/api/v1/projects/{projectId}/executions/{runId}/nodes/{nodeId}/hold")
    public ExecutionDtos.NodeExecutionView holdNodeGate(
            @PathVariable UUID projectId,
            @PathVariable UUID runId,
            @PathVariable UUID nodeId,
            @RequestBody ExecutionDtos.HoldNodeGateRequest request) {
        return executions.holdNodeGate(currentUser.requireUserId(), projectId, runId, nodeId, request.hold());
    }

    @PostMapping("/api/v1/projects/{projectId}/executions/{runId}/nodes/{nodeId}/gate/approve")
    public ExecutionDtos.NodeExecutionView approveNodeGate(
            @PathVariable UUID projectId,
            @PathVariable UUID runId,
            @PathVariable UUID nodeId,
            @RequestBody(required = false) ExecutionDtos.ApproveNodeGateRequest request) {
        return executions.approveNodeGate(currentUser.requireUserId(), projectId, runId, nodeId, request);
    }

    @PostMapping("/api/v1/projects/{projectId}/executions/{runId}/nodes/{nodeId}/gate/regenerate")
    public ExecutionDtos.NodeExecutionView regenerateNodeGate(
            @PathVariable UUID projectId,
            @PathVariable UUID runId,
            @PathVariable UUID nodeId,
            @Valid @RequestBody ExecutionDtos.RegenerateNodeGateRequest request) {
        return executions.regenerateNodeGate(currentUser.requireUserId(), projectId, runId, nodeId, request);
    }

    @GetMapping("/api/v1/projects/{projectId}/executions/{runId}/nodes/{nodeId}/versions")
    public java.util.List<ExecutionDtos.NodeExecutionVersionView> listNodeVersions(
            @PathVariable UUID projectId,
            @PathVariable UUID runId,
            @PathVariable UUID nodeId) {
        return executions.listNodeVersions(currentUser.requireUserId(), projectId, runId, nodeId);
    }

    /**
     * Opens a Server-Sent Events (SSE) stream of execution lifecycle events, replaying missed events if {@code Last-Event-ID} is provided.
     *
     * @param projectId unique identifier of the project
     * @param runId unique identifier of the execution run
     * @param lastEventId optional SSE event ID for resuming a disconnected stream
     * @return active {@link SseEmitter} streaming execution events
     */
    @GetMapping(path = "/api/v1/projects/{projectId}/executions/{runId}/events", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter events(
            @PathVariable UUID projectId,
            @PathVariable UUID runId,
            @RequestHeader(value = "Last-Event-ID", required = false) String lastEventId) {
        return executions.stream(currentUser.requireUserId(), projectId, runId, lastEventId);
    }
}
