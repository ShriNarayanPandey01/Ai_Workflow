package com.example.aiworkflow.approval.api;

import com.example.aiworkflow.approval.application.ApprovalService;
import com.example.aiworkflow.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for listing pending human-in-the-loop approvals and recording approval decisions.
 */
@RestController
public class ApprovalController {

    private final ApprovalService approvals;
    private final CurrentUser currentUser;

    public ApprovalController(ApprovalService approvals, CurrentUser currentUser) {
        this.approvals = approvals;
        this.currentUser = currentUser;
    }

    /**
     * Lists approval requests visible to the authenticated user, optionally filtered by project.
     *
     * @param projectId optional project ID to scope the returned approvals
     * @return list of approval requests
     */
    @GetMapping("/api/v1/approvals")
    public List<ApprovalDtos.ApprovalResponse> list(@RequestParam(required = false) UUID projectId) {
        return approvals.list(currentUser.requireUserId(), projectId);
    }

    @GetMapping("/api/v1/approvals/gates")
    public List<ApprovalDtos.PendingGateResponse> listPendingGates(@RequestParam(required = false) UUID projectId) {
        return approvals.listPendingGates(currentUser.requireUserId(), projectId);
    }

    /**
     * Submits an approve or reject decision for a paused execution approval gate and notifies the execution plane.
     *
     * @param projectId unique identifier of the project
     * @param runId unique identifier of the execution run awaiting approval
     * @param approvalId unique identifier of the approval request
     * @param request decision payload (approved/rejected and optional comment)
     * @return updated approval record
     */
    @PostMapping("/api/v1/projects/{projectId}/executions/{runId}/approvals/{approvalId}/decision")
    public ApprovalDtos.ApprovalResponse decide(
            @PathVariable UUID projectId,
            @PathVariable UUID runId,
            @PathVariable UUID approvalId,
            @Valid @RequestBody ApprovalDtos.DecisionRequest request) {
        return approvals.decide(currentUser.requireUserId(), projectId, runId, approvalId, request);
    }
}
