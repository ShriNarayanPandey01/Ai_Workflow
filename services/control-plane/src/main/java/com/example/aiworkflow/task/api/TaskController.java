package com.example.aiworkflow.task.api;

import com.example.aiworkflow.common.pagination.CursorPage;
import com.example.aiworkflow.security.CurrentUser;
import com.example.aiworkflow.task.application.TaskService;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for inspecting long-running tasks, their item-level progress, cancellation, and artifact downloads.
 */
@RestController
public class TaskController {

    private final TaskService tasks;
    private final CurrentUser currentUser;

    public TaskController(TaskService tasks, CurrentUser currentUser) {
        this.tasks = tasks;
        this.currentUser = currentUser;
    }

    /**
     * Lists all tasks spawned within a specific workflow execution run.
     *
     * @param projectId unique identifier of the project
     * @param runId unique identifier of the execution run
     * @return list of task summaries for the run
     */
    @GetMapping("/api/v1/projects/{projectId}/executions/{runId}/tasks")
    public List<TaskDtos.TaskSummary> listForRun(@PathVariable UUID projectId, @PathVariable UUID runId) {
        return tasks.listForRun(currentUser.requireUserId(), projectId, runId);
    }

    /**
     * Retrieves detailed status and metadata for a single task.
     *
     * @param projectId unique identifier of the project
     * @param taskId unique identifier of the task
     * @return detailed task view
     */
    @GetMapping("/api/v1/projects/{projectId}/tasks/{taskId}")
    public TaskDtos.TaskDetail get(@PathVariable UUID projectId, @PathVariable UUID taskId) {
        return tasks.get(currentUser.requireUserId(), projectId, taskId);
    }

    /**
     * Lists individual work items processed by a task using cursor-based pagination.
     *
     * @param projectId unique identifier of the project
     * @param taskId unique identifier of the task
     * @param cursor opaque pagination cursor from a previous page, or {@code null} for the first page
     * @param limit maximum number of task items to return
     * @return paginated list of task items
     */
    @GetMapping("/api/v1/projects/{projectId}/tasks/{taskId}/items")
    public CursorPage<TaskDtos.TaskItemView> items(
            @PathVariable UUID projectId,
            @PathVariable UUID taskId,
            @RequestParam(required = false) String cursor,
            @RequestParam(defaultValue = "20") int limit) {
        return tasks.listItems(currentUser.requireUserId(), projectId, taskId, cursor, limit);
    }

    /**
     * Requests cancellation of an active task.
     *
     * @param projectId unique identifier of the project
     * @param taskId unique identifier of the task to cancel
     * @return cancellation status response
     */
    @PostMapping("/api/v1/projects/{projectId}/tasks/{taskId}/cancel")
    public TaskDtos.TaskCancelResponse cancel(@PathVariable UUID projectId, @PathVariable UUID taskId) {
        return tasks.cancel(currentUser.requireUserId(), projectId, taskId);
    }

    /**
     * Generates a presigned download URL for a task output artifact.
     *
     * @param projectId unique identifier of the project
     * @param artifactId unique identifier of the artifact
     * @return download response containing the presigned URL and metadata
     */
    @GetMapping("/api/v1/projects/{projectId}/artifacts/{artifactId}/download")
    public TaskDtos.ArtifactDownloadResponse download(
            @PathVariable UUID projectId, @PathVariable UUID artifactId) {
        return tasks.download(currentUser.requireUserId(), projectId, artifactId);
    }
}
