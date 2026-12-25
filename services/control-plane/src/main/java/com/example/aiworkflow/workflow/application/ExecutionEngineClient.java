package com.example.aiworkflow.workflow.application;

import com.example.aiworkflow.common.problem.ProblemException;
import com.example.aiworkflow.config.ExecutionApiProperties;
import com.example.aiworkflow.workflow.api.WorkflowDtos.ChatMessageDto;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

/**
 * Internal HTTP client calling execution-api's AI workflow generator endpoint.
 */
@Component
public class ExecutionEngineClient {

    private final RestClient restClient;
    private final String authToken;

    public ExecutionEngineClient(ExecutionApiProperties properties) {
        this.authToken = properties.authToken() == null ? "" : properties.authToken().trim();
        Duration timeout = properties.timeout() == null ? Duration.ofSeconds(120) : properties.timeout();
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout((int) Math.min(timeout.toMillis(), 10_000));
        requestFactory.setReadTimeout((int) timeout.toMillis());
        this.restClient = RestClient.builder()
                .baseUrl(properties.baseUrl().replaceAll("/+$", ""))
                .requestFactory(requestFactory)
                .build();
    }

    public GenerateEngineResponse generateWorkflow(GenerateEngineRequest payload) {
        if (authToken.isBlank()) {
            throw new ProblemException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "EXECUTION_API_UNCONFIGURED",
                    "Internal auth token for execution-api is not configured");
        }
        try {
            GenerateEngineResponse response = restClient
                    .post()
                    .uri("/internal/v1/workflows/generate")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + authToken)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(payload)
                    .retrieve()
                    .body(GenerateEngineResponse.class);
            if (response == null) {
                throw new ProblemException(
                        HttpStatus.BAD_GATEWAY,
                        "EXECUTION_API_EMPTY_RESPONSE",
                        "Execution engine returned an empty response");
            }
            return response;
        } catch (RestClientResponseException ex) {
            if (ex.getStatusCode().value() == 422) {
                throw new ProblemException(
                        HttpStatus.UNPROCESSABLE_ENTITY,
                        "AI_GENERATION_INVALID_OUTPUT",
                        "AI model returned invalid workflow JSON. Please try again.");
            }
            if (ex.getStatusCode().value() == 400) {
                throw new ProblemException(
                        HttpStatus.BAD_REQUEST,
                        "AI_GENERATION_BAD_REQUEST",
                        "Invalid workflow generation request");
            }
            throw new ProblemException(
                    HttpStatus.BAD_GATEWAY,
                    "EXECUTION_API_ERROR",
                    "Execution engine failed to generate workflow (HTTP " + ex.getStatusCode().value() + ")");
        } catch (ResourceAccessException ex) {
            String msg = ex.getMessage() == null ? "" : ex.getMessage().toLowerCase();
            if (msg.contains("timed out") || msg.contains("timeout")) {
                throw new ProblemException(
                        HttpStatus.GATEWAY_TIMEOUT,
                        "EXECUTION_API_TIMEOUT",
                        "Workflow generation timed out while contacting the AI provider");
            }
            throw new ProblemException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "EXECUTION_API_UNAVAILABLE",
                    "Execution engine API is unavailable. Ensure execution-api is running.");
        }
    }

    public record GenerateEngineRequest(
            String message,
            @JsonProperty("workflow_id") UUID workflowId,
            @JsonProperty("workflow_name") String workflowName,
            List<ChatMessageDto> history,
            String provider,
            String model,
            @JsonProperty("current_definition") JsonNode currentDefinition,
            @JsonProperty("validation_errors") List<Map<String, Object>> validationErrors) {}

    public record GenerateEngineResponse(
            String reply,
            String summary,
            List<String> stages,
            JsonNode definition,
            String provider,
            String model,
            Map<String, Integer> usage) {}
}
