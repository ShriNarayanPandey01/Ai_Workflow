package com.example.aiworkflow.dataset.api;

import com.example.aiworkflow.dataset.application.DatasetService;
import java.util.UUID;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Internal service-to-service REST endpoint for issuing document download URLs to downstream services (e.g. RAG).
 */
@RestController
public class InternalDocumentController {

    private final DatasetService datasets;

    public InternalDocumentController(DatasetService datasets) {
        this.datasets = datasets;
    }

    /**
     * Generates a short-lived presigned download URL for a document so internal workers can fetch its raw content.
     *
     * @param documentId unique identifier of the document
     * @return download intent containing the presigned URL and document metadata
     */
    @PostMapping("/internal/v1/documents/{documentId}/download-intent")
    public DatasetDtos.DownloadIntentResponse downloadIntent(@PathVariable UUID documentId) {
        return datasets.downloadIntent(documentId);
    }
}
