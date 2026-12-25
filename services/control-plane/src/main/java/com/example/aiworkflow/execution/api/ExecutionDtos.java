package com.example.aiworkflow.execution.api;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class ExecutionDtos {

    private ExecutionDtos() {}

    public record StartExecutionRequest(
            @NotBlank String mode,
            @NotNull JsonNode input,
            @NotBlank @Size(max = 256) String idempotencyKey,
            UUID workflowVersionId) {}

    public record StartExecutionResponse(UUID runId) {}

    public record ExecutionSummary(
            UUID runId,
            UUID workflowId,
            UUID workflowVersionId,
            String mode,
            String status,
            String pauseState,
            UUID pauseId,
            String waitingReason,
            Instant createdAt,
            Instant updatedAt) {}

    public record HoldNodeGateRequest(boolean hold) {}

    public record ApproveNodeGateRequest(Integer selectedVersion, JsonNode editedOutput) {}

    public record RegenerateNodeGateRequest(@NotBlank @Size(max = 16000) String feedback) {}

    public record NodeExecutionVersionView(
            UUID nodeId,
            int version,
            String nodeType,
            JsonNode output,
            String feedback,
            String provenance,
            Integer promptTokens,
            Integer completionTokens,
            Integer totalTokens,
            Long durationMs,
            Instant createdAt) {}

    public record NodeExecutionView(
            UUID nodeId,
            int attempt,
            String status,
            JsonNode input,
            JsonNode output,
            JsonNode error,
            UUID gateId,
            String gateState,
            int activeVersion,
            String provenance,
            Long durationMs) {}

    public record ExecutionDetail(
            UUID runId,
            UUID projectId,
            UUID workflowId,
            UUID workflowVersionId,
            String mode,
            String status,
            String pauseState,
            UUID pauseId,
            String waitingReason,
            UUID interruptId,
            JsonNode input,
            JsonNode output,
            int lastSequence,
            String errorCode,
            Instant createdAt,
            Instant updatedAt,
            List<NodeExecutionView> nodes) {}
}
