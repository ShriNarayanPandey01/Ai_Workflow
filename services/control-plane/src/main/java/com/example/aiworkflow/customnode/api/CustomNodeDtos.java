package com.example.aiworkflow.customnode.api;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class CustomNodeDtos {

    private CustomNodeDtos() {}

    public record HttpConnectorSpec(
            @NotBlank String method,
            @NotBlank @Size(max = 2048) String urlTemplate,
            List<String> headerAllowlist,
            Integer timeoutSeconds,
            Integer maxResponseBytes,
            Integer maxRedirects,
            boolean requiresHeaderAuth) {}

    public record CreateCustomNodeRequest(
            @NotBlank @Size(max = 128) String displayName,
            @Size(max = 1024) String description,
            @Size(max = 32) String category,
            @Size(max = 24) String visibility,
            @NotNull HttpConnectorSpec connector,
            JsonNode manifestOverride) {}

    public record UpdateVisibilityRequest(@NotBlank String visibility) {}

    public record CustomNodeResponse(
            UUID id,
            UUID projectId,
            UUID workspaceId,
            String nodeType,
            String displayName,
            String description,
            String category,
            String visibility,
            JsonNode manifest,
            JsonNode connectorSpec,
            boolean ownedByProject,
            Instant createdAt,
            Instant updatedAt) {}
}
