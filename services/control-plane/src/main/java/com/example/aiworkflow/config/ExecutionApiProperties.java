package com.example.aiworkflow.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

@ConfigurationProperties(prefix = "aiw.execution-api")
public record ExecutionApiProperties(
        @DefaultValue("http://localhost:8088") String baseUrl,
        @DefaultValue("") String authToken,
        @DefaultValue("PT120S") Duration timeout) {}
