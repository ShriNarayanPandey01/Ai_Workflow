package com.example.aiworkflow.project.api;

import com.example.aiworkflow.common.pagination.CursorPage;
import com.example.aiworkflow.project.application.ProjectService;
import com.example.aiworkflow.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for creating, listing, retrieving, and updating projects accessible to the current user.
 */
@RestController
@RequestMapping("/api/v1/projects")
public class ProjectController {

    private final ProjectService projectService;
    private final CurrentUser currentUser;

    public ProjectController(ProjectService projectService, CurrentUser currentUser) {
        this.projectService = projectService;
        this.currentUser = currentUser;
    }

    /**
     * Lists projects the authenticated user is a member of using cursor-based pagination.
     *
     * @param cursor opaque pagination cursor from a previous page, or {@code null} for the first page
     * @param limit maximum number of projects to return
     * @return paginated list of project summaries
     */
    @GetMapping
    public CursorPage<ProjectDtos.ProjectResponse> list(
            @RequestParam(required = false) String cursor, @RequestParam(defaultValue = "20") int limit) {
        return projectService.list(currentUser.requireUserId(), cursor, limit);
    }

    /**
     * Creates a new project and assigns the authenticated user as its owner.
     *
     * @param request project creation details
     * @return newly created project representation
     */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ProjectDtos.ProjectResponse create(@Valid @RequestBody ProjectDtos.CreateProjectRequest request) {
        return projectService.create(currentUser.requireUserId(), request);
    }

    /**
     * Retrieves details for a single project if the authenticated user has access.
     *
     * @param projectId unique identifier of the project
     * @return project representation
     */
    @GetMapping("/{projectId}")
    public ProjectDtos.ProjectResponse get(@PathVariable UUID projectId) {
        return projectService.get(currentUser.requireUserId(), projectId);
    }

    /**
     * Partially updates mutable metadata (such as name or description) on an existing project.
     *
     * @param projectId unique identifier of the project to update
     * @param request partial update payload
     * @return updated project representation
     */
    @PatchMapping("/{projectId}")
    public ProjectDtos.ProjectResponse patch(
            @PathVariable UUID projectId, @Valid @RequestBody ProjectDtos.PatchProjectRequest request) {
        return projectService.patch(currentUser.requireUserId(), projectId, request);
    }
}
