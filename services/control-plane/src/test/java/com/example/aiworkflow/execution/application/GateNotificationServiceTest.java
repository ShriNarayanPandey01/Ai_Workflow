package com.example.aiworkflow.execution.application;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;
import org.junit.jupiter.api.Test;

class GateNotificationServiceTest {

    @Test
    void rejectsUnsafeSsrfWebhookUrls() {
        assertThat(GateNotificationService.isSafeOutboundUrl("http://127.0.0.1/hook")).isFalse();
        assertThat(GateNotificationService.isSafeOutboundUrl("http://localhost:8080/hook")).isFalse();
        assertThat(GateNotificationService.isSafeOutboundUrl("http://169.254.169.254/latest/meta-data/")).isFalse();
        assertThat(GateNotificationService.isSafeOutboundUrl("file:///etc/passwd")).isFalse();
        assertThat(GateNotificationService.isSafeOutboundUrl("https://user:pass@example.com/hook")).isFalse();
    }

    @Test
    void formatsDeepLinkedNotificationMessage() {
        UUID runId = UUID.fromString("11111111-1111-4111-8111-111111111111");
        UUID nodeId = UUID.fromString("22222222-2222-4222-8222-222222222222");
        String msg = GateNotificationService.formatMessage(
                "NODE_GATE",
                runId,
                nodeId,
                "v2 ready for review",
                "http://localhost:5173/projects/p1/runs/" + runId);

        assertThat(msg).contains("Live AI Gate waiting");
        assertThat(msg).contains("11111111");
        assertThat(msg).contains("22222222");
        assertThat(msg).contains("v2 ready for review");
        assertThat(msg).contains("/projects/p1/runs/" + runId);
    }
}
