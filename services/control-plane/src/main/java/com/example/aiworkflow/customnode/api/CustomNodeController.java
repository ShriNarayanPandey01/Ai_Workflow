package com.example.aiworkflow.customnode.api;

import com.example.aiworkflow.customnode.application.CustomNodeService;
import com.example.aiworkflow.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for project-owned, workspace-shared, and public-catalog declarative custom nodes.
 */
@RestController
public class CustomNodeController {

    private final CustomNodeService customNodes;
    private final CurrentUser currentUser;

    public CustomNodeController(CustomNodeService customNodes, CurrentUser currentUser) {
        this.customNodes = customNodes;
        this.currentUser = currentUser;
    }

    @GetMapping("/api/v1/projects/{projectId}/custom-nodes")
    public List<CustomNodeDtos.CustomNodeResponse> list(@PathVariable UUID projectId) {
        return customNodes.list(currentUser.requireUserId(), projectId);
    }

    @PostMapping("/api/v1/projects/{projectId}/custom-nodes")
    @ResponseStatus(HttpStatus.CREATED)
    public CustomNodeDtos.CustomNodeResponse create(
            @PathVariable UUID projectId,
            @Valid @RequestBody CustomNodeDtos.CreateCustomNodeRequest request) {
        return customNodes.create(currentUser.requireUserId(), projectId, request);
    }

    @PatchMapping("/api/v1/projects/{projectId}/custom-nodes/{customNodeId}/visibility")
    public CustomNodeDtos.CustomNodeResponse updateVisibility(
            @PathVariable UUID projectId,
            @PathVariable UUID customNodeId,
            @Valid @RequestBody CustomNodeDtos.UpdateVisibilityRequest request) {
        return customNodes.updateVisibility(
                currentUser.requireUserId(), projectId, customNodeId, request.visibility());
    }

    @DeleteMapping("/api/v1/projects/{projectId}/custom-nodes/{customNodeId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable UUID projectId, @PathVariable UUID customNodeId) {
        customNodes.delete(currentUser.requireUserId(), projectId, customNodeId);
    }
}
