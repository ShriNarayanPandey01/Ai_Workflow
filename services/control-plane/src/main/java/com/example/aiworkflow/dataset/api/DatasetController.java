package com.example.aiworkflow.dataset.api;

import com.example.aiworkflow.dataset.application.DatasetService;
import com.example.aiworkflow.security.CurrentUser;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for managing project datasets and presigned document upload/confirmation flows.
 */
@RestController
@RequestMapping("/api/v1/projects/{projectId}/datasets")
public class DatasetController {

    private final DatasetService datasets;
    private final CurrentUser currentUser;

    public DatasetController(DatasetService datasets, CurrentUser currentUser) {
        this.datasets = datasets;
        this.currentUser = currentUser;
    }

    /**
     * Lists all datasets belonging to a project.
     *
     * @param projectId unique identifier of the project
     * @return list of dataset summaries
     */
    @GetMapping
    public List<DatasetDtos.DatasetResponse> list(@PathVariable UUID projectId) {
        return datasets.list(currentUser.requireUserId(), projectId);
    }

    /**
     * Creates a new dataset container within a project.
     *
     * @param projectId unique identifier of the project
     * @param request dataset creation payload
     * @return newly created dataset representation
     */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public DatasetDtos.DatasetResponse create(
            @PathVariable UUID projectId, @Valid @RequestBody DatasetDtos.CreateDatasetRequest request) {
        return datasets.create(currentUser.requireUserId(), projectId, request);
    }

    /**
     * Generates a presigned object-storage upload URL so the client can upload a document directly to MinIO/S3.
     *
     * @param projectId unique identifier of the project
     * @param datasetId unique identifier of the target dataset
     * @param request upload metadata (filename, content type, size)
     * @return presigned upload intent containing the upload URL and document ID
     */
    @PostMapping("/{datasetId}/documents/uploads")
    @ResponseStatus(HttpStatus.CREATED)
    public DatasetDtos.UploadIntentResponse upload(
            @PathVariable UUID projectId,
            @PathVariable UUID datasetId,
            @Valid @RequestBody DatasetDtos.CreateUploadRequest request) {
        return datasets.createUpload(currentUser.requireUserId(), projectId, datasetId, request);
    }

    /**
     * Confirms a completed object-storage upload and triggers document ingestion/indexing.
     *
     * @param projectId unique identifier of the project
     * @param datasetId unique identifier of the dataset
     * @param request confirmation payload identifying the uploaded document
     * @return confirmed document metadata
     */
    @PostMapping("/{datasetId}/documents")
    public DatasetDtos.DocumentResponse confirm(
            @PathVariable UUID projectId,
            @PathVariable UUID datasetId,
            @Valid @RequestBody DatasetDtos.ConfirmDocumentRequest request) {
        return datasets.confirm(currentUser.requireUserId(), projectId, datasetId, request);
    }

    /**
     * Lists all documents registered in a dataset.
     *
     * @param projectId unique identifier of the project
     * @param datasetId unique identifier of the dataset
     * @return list of document representations
     */
    @GetMapping("/{datasetId}/documents")
    public List<DatasetDtos.DocumentResponse> listDocuments(
            @PathVariable UUID projectId, @PathVariable UUID datasetId) {
        return datasets.listDocuments(currentUser.requireUserId(), projectId, datasetId);
    }

    /**
     * Deletes a document from a dataset and schedules cleanup of its stored object and embeddings.
     *
     * @param projectId unique identifier of the project
     * @param datasetId unique identifier of the dataset
     * @param documentId unique identifier of the document to delete
     */
    @DeleteMapping("/{datasetId}/documents/{documentId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(
            @PathVariable UUID projectId, @PathVariable UUID datasetId, @PathVariable UUID documentId) {
        datasets.deleteDocument(currentUser.requireUserId(), projectId, datasetId, documentId);
    }
}
