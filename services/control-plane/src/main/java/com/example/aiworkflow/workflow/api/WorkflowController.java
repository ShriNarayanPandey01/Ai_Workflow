package com.example.aiworkflow.workflow.api;

import com.example.aiworkflow.common.pagination.CursorPage;
import com.example.aiworkflow.security.CurrentUser;
import com.example.aiworkflow.workflow.application.WorkflowAiService;
import com.example.aiworkflow.workflow.application.WorkflowDraftService;
import com.example.aiworkflow.workflow.application.WorkflowPublicationService;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for workflow authoring, draft persistence, graph validation, and version publication within a project.
 */
@RestController
@RequestMapping("/api/v1/projects/{projectId}/workflows")
public class WorkflowController {

    private final WorkflowDraftService drafts;
    private final WorkflowPublicationService publication;
    private final WorkflowAiService aiService;
    private final CurrentUser currentUser;

    public WorkflowController(
            WorkflowDraftService drafts,
            WorkflowPublicationService publication,
            WorkflowAiService aiService,
            CurrentUser currentUser) {
        this.drafts = drafts;
        this.publication = publication;
        this.aiService = aiService;
        this.currentUser = currentUser;
    }

    /**
     * Lists workflows belonging to a project using cursor-based pagination.
     *
     * @param projectId unique identifier of the project
     * @param cursor opaque pagination cursor from a previous page, or {@code null} for the first page
     * @param limit maximum number of workflows to return
     * @return paginated list of workflow summaries
     */
    @GetMapping
    public CursorPage<WorkflowDtos.WorkflowSummary> list(
            @PathVariable UUID projectId,
            @RequestParam(required = false) String cursor,
            @RequestParam(defaultValue = "20") int limit) {
        return drafts.list(currentUser.requireUserId(), projectId, cursor, limit);
    }

    /**
     * Creates a new workflow and initializes its mutable draft within the specified project.
     *
     * @param projectId unique identifier of the parent project
     * @param request workflow creation payload
     * @return summary of the newly created workflow
     */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public WorkflowDtos.WorkflowSummary create(
            @PathVariable UUID projectId, @Valid @RequestBody WorkflowDtos.CreateWorkflowRequest request) {
        return drafts.create(currentUser.requireUserId(), projectId, request);
    }

    /**
     * Retrieves summary metadata for a specific workflow in a project.
     *
     * @param projectId unique identifier of the project
     * @param workflowId unique identifier of the workflow
     * @return workflow summary
     */
    @GetMapping("/{workflowId}")
    public WorkflowDtos.WorkflowSummary get(@PathVariable UUID projectId, @PathVariable UUID workflowId) {
        return drafts.get(currentUser.requireUserId(), projectId, workflowId);
    }

    /**
     * Fetches the current mutable draft graph and metadata for a workflow.
     *
     * @param projectId unique identifier of the project
     * @param workflowId unique identifier of the workflow
     * @return current draft state
     */
    @GetMapping("/{workflowId}/draft")
    public WorkflowDtos.DraftResponse getDraft(@PathVariable UUID projectId, @PathVariable UUID workflowId) {
        return drafts.getDraft(currentUser.requireUserId(), projectId, workflowId);
    }

    /**
     * Replaces or updates the mutable draft graph for a workflow (with optimistic concurrency checks if provided).
     *
     * @param projectId unique identifier of the project
     * @param workflowId unique identifier of the workflow
     * @param request updated draft graph payload
     * @return persisted draft state
     */
    @PutMapping("/{workflowId}/draft")
    public WorkflowDtos.DraftResponse putDraft(
            @PathVariable UUID projectId,
            @PathVariable UUID workflowId,
            @Valid @RequestBody WorkflowDtos.PutDraftRequest request) {
        return drafts.putDraft(currentUser.requireUserId(), projectId, workflowId, request);
    }

    /**
     * Validates the current workflow draft against node manifest schemas and graph rules without publishing.
     *
     * @param projectId unique identifier of the project
     * @param workflowId unique identifier of the workflow
     * @return validation result containing any errors or warnings
     */
    @PostMapping("/{workflowId}/validate")
    public WorkflowDtos.ValidateResponse validate(@PathVariable UUID projectId, @PathVariable UUID workflowId) {
        return publication.validate(currentUser.requireUserId(), projectId, workflowId);
    }

    /**
     * Generates or iteratively refines a workflow graph preview from plain English using the configured AI provider,
     * validating and auto-repairing until valid or retry budget is exhausted.
     */
    @PostMapping("/{workflowId}/generate")
    public WorkflowDtos.GenerateWorkflowResponse generate(
            @PathVariable UUID projectId,
            @PathVariable UUID workflowId,
            @Valid @RequestBody WorkflowDtos.GenerateWorkflowRequest request) {
        return aiService.generate(currentUser.requireUserId(), projectId, workflowId, request);
    }

    /**
     * Validates the current draft and publishes it as a new immutable workflow version.
     *
     * @param projectId unique identifier of the project
     * @param workflowId unique identifier of the workflow
     * @return newly published immutable version details
     */
    @PostMapping("/{workflowId}/publish")
    @ResponseStatus(HttpStatus.CREATED)
    public WorkflowDtos.VersionDetail publish(@PathVariable UUID projectId, @PathVariable UUID workflowId) {
        return publication.publish(currentUser.requireUserId(), projectId, workflowId);
    }

    /**
     * Lists all published immutable versions of a workflow.
     *
     * @param projectId unique identifier of the project
     * @param workflowId unique identifier of the workflow
     * @return list of published version summaries
     */
    @GetMapping("/{workflowId}/versions")
    public List<WorkflowDtos.VersionSummary> versions(@PathVariable UUID projectId, @PathVariable UUID workflowId) {
        return publication.listVersions(currentUser.requireUserId(), projectId, workflowId);
    }

    /**
     * Retrieves the full definition of a specific published workflow version.
     *
     * @param projectId unique identifier of the project
     * @param workflowId unique identifier of the workflow
     * @param version 1-based version number to retrieve
     * @return immutable version details including graph definition
     */
    @GetMapping("/{workflowId}/versions/{version}")
    public WorkflowDtos.VersionDetail version(
            @PathVariable UUID projectId, @PathVariable UUID workflowId, @PathVariable int version) {
        return publication.getVersion(currentUser.requireUserId(), projectId, workflowId, version);
    }
}
