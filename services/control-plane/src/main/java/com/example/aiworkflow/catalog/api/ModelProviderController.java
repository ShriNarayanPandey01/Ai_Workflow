package com.example.aiworkflow.catalog.api;

import com.example.aiworkflow.catalog.ModelProviderRegistryService;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoint exposing supported AI providers and curated models for the editor UI.
 */
@RestController
@RequestMapping("/api/v1/model-providers")
public class ModelProviderController {

    private final ModelProviderRegistryService registry;

    public ModelProviderController(ModelProviderRegistryService registry) {
        this.registry = registry;
    }

    @GetMapping
    public Map<String, List<JsonNode>> list(
            @RequestParam(name = "capability", required = false) String capability) {
        return Map.of("items", registry.list(capability));
    }
}
