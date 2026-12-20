package com.example.aiworkflow.catalog;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.networknt.schema.JsonSchema;
import com.networknt.schema.JsonSchemaFactory;
import com.networknt.schema.SchemaLocation;
import com.networknt.schema.ValidationMessage;
import jakarta.annotation.PostConstruct;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.springframework.stereotype.Service;

/**
 * Loads and validates the shared AI provider registry from contracts/providers/registry.json.
 */
@Service
public class ModelProviderRegistryService {

    private final ContractsPaths paths;
    private final ObjectMapper objectMapper;
    private final JsonSchemaFactory schemaFactory;
    private List<JsonNode> publicProviders = List.of();

    public ModelProviderRegistryService(
            ContractsPaths paths, ObjectMapper objectMapper, JsonSchemaFactory schemaFactory) {
        this.paths = paths;
        this.objectMapper = objectMapper;
        this.schemaFactory = schemaFactory;
    }

    @PostConstruct
    public void load() throws IOException {
        Path registryFile = paths.providerRegistry();
        Path schemaFile = paths.providerRegistrySchema();
        if (!Files.isRegularFile(registryFile)) {
            throw new IllegalStateException("Provider registry not found at " + registryFile);
        }
        if (!Files.isRegularFile(schemaFile)) {
            throw new IllegalStateException("Provider registry schema not found at " + schemaFile);
        }
        JsonSchema schema = schemaFactory.getSchema(SchemaLocation.of(schemaFile.toUri().toString()));
        JsonNode raw = objectMapper.readTree(registryFile.toFile());
        Set<ValidationMessage> errors = schema.validate(raw);
        if (!errors.isEmpty()) {
            throw new IllegalStateException(
                    "Invalid provider registry: " + errors.iterator().next().getMessage());
        }
        List<JsonNode> items = new ArrayList<>();
        for (JsonNode provider : raw.path("providers")) {
            ObjectNode sanitized = objectMapper.createObjectNode();
            sanitized.put("id", provider.path("id").asText());
            sanitized.put("display_name", provider.path("display_name").asText());
            sanitized.put("api_style", provider.path("api_style").asText());
            sanitized.put("default_base_url", provider.path("default_base_url").asText());
            sanitized.set("capabilities", provider.path("capabilities").deepCopy());
            sanitized.set("models", provider.path("models").deepCopy());
            if (provider.has("aliases")) {
                sanitized.set("aliases", provider.path("aliases").deepCopy());
            }
            items.add(sanitized);
        }
        this.publicProviders = List.copyOf(items);
    }

    public List<JsonNode> list(String capability) {
        if (capability == null || capability.isBlank()) {
            return publicProviders;
        }
        String normalized = capability.trim().toLowerCase();
        List<JsonNode> filtered = new ArrayList<>();
        for (JsonNode provider : publicProviders) {
            if (hasCapability(provider.path("capabilities"), normalized)) {
                filtered.add(provider);
            }
        }
        return filtered;
    }

    private static boolean hasCapability(JsonNode capabilities, String target) {
        if (!(capabilities instanceof ArrayNode array)) {
            return false;
        }
        for (JsonNode entry : array) {
            if (target.equalsIgnoreCase(entry.asText())) {
                return true;
            }
        }
        return false;
    }
}
