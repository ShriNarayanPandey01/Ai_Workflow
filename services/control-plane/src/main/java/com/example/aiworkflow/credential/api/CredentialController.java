package com.example.aiworkflow.credential.api;

import com.example.aiworkflow.credential.application.CredentialService;
import com.example.aiworkflow.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for managing encrypted project credentials (stored and referenced by ID, never returned in plaintext).
 */
@RestController
@RequestMapping("/api/v1/projects/{projectId}/credentials")
public class CredentialController {

    private final CredentialService credentials;
    private final CurrentUser currentUser;

    public CredentialController(CredentialService credentials, CurrentUser currentUser) {
        this.credentials = credentials;
        this.currentUser = currentUser;
    }

    /**
     * Lists credential metadata (without secret values) configured within a project.
     *
     * @param projectId unique identifier of the project
     * @return list of credential metadata summaries
     */
    @GetMapping
    public List<CredentialDtos.CredentialResponse> list(@PathVariable UUID projectId) {
        return credentials.list(currentUser.requireUserId(), projectId);
    }

    /**
     * Encrypts and stores a new credential in the specified project.
     *
     * @param projectId unique identifier of the project
     * @param request credential creation payload containing name, provider/type, and secret data
     * @return created credential metadata (secret values omitted)
     */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public CredentialDtos.CredentialResponse create(
            @PathVariable UUID projectId, @Valid @RequestBody CredentialDtos.CreateCredentialRequest request) {
        return credentials.create(currentUser.requireUserId(), projectId, request);
    }

    /**
     * Updates an existing credential's metadata or rotates its encrypted secret payload.
     *
     * @param projectId unique identifier of the project
     * @param credentialId unique identifier of the credential to update
     * @param request credential update payload
     * @return updated credential metadata
     */
    @PutMapping("/{credentialId}")
    public CredentialDtos.CredentialResponse update(
            @PathVariable UUID projectId,
            @PathVariable UUID credentialId,
            @Valid @RequestBody CredentialDtos.UpdateCredentialRequest request) {
        return credentials.update(currentUser.requireUserId(), projectId, credentialId, request);
    }

    /**
     * Permanently deletes a credential from the project.
     *
     * @param projectId unique identifier of the project
     * @param credentialId unique identifier of the credential to delete
     */
    @DeleteMapping("/{credentialId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable UUID projectId, @PathVariable UUID credentialId) {
        credentials.delete(currentUser.requireUserId(), projectId, credentialId);
    }
}
