package com.example.aiworkflow.execution.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.net.InetAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Optional SSRF-safe outbound notifications (Slack / Discord / Telegram) when a workflow
 * pauses for a Human Approval or a Live AI Gate. Disabled silently when no URL/token is set.
 */
@Service
public class GateNotificationService {

    private static final Logger log = LoggerFactory.getLogger(GateNotificationService.class);
    private static final Set<String> ALLOWED_SCHEMES = Set.of("http", "https");

    private final String webhookUrl;
    private final String telegramBotToken;
    private final String telegramChatId;
    private final String publicAppUrl;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    public GateNotificationService(
            @Value("${aiw.notifications.webhook-url:}") String webhookUrl,
            @Value("${aiw.notifications.telegram-bot-token:}") String telegramBotToken,
            @Value("${aiw.notifications.telegram-chat-id:}") String telegramChatId,
            @Value("${aiw.notifications.public-app-url:http://localhost:5173}") String publicAppUrl,
            ObjectMapper objectMapper) {
        this.webhookUrl = webhookUrl == null ? "" : webhookUrl.trim();
        this.telegramBotToken = telegramBotToken == null ? "" : telegramBotToken.trim();
        this.telegramChatId = telegramChatId == null ? "" : telegramChatId.trim();
        this.publicAppUrl = publicAppUrl == null ? "" : publicAppUrl.trim().replaceAll("/+$", "");
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(5))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    public void notifyWaiting(UUID projectId, UUID runId, UUID nodeId, String kind, String summary) {
        if (webhookUrl.isEmpty() && (telegramBotToken.isEmpty() || telegramChatId.isEmpty())) {
            return;
        }
        String link = publicAppUrl + "/projects/" + projectId + "/runs/" + runId;
        String message = formatMessage(kind, runId, nodeId, summary, link);
        if (!webhookUrl.isEmpty()) {
            sendWebhook(webhookUrl, message, link);
        }
        if (!telegramBotToken.isEmpty() && !telegramChatId.isEmpty()) {
            sendTelegram(telegramBotToken, telegramChatId, message);
        }
    }

    static String formatMessage(String kind, UUID runId, UUID nodeId, String summary, String link) {
        String label = "NODE_GATE".equals(kind) ? "Live AI Gate waiting" : "Human approval required";
        String shortRun = runId.toString().substring(0, 8);
        String shortNode = nodeId != null ? nodeId.toString().substring(0, 8) : "unknown";
        String body = (summary == null || summary.isBlank()) ? "" : " — " + summary;
        return label + " (run " + shortRun + ", step " + shortNode + ")" + body + "\nOpen: " + link;
    }

    static boolean isSafeOutboundUrl(String rawUrl) {
        try {
            URI uri = URI.create(rawUrl);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme == null || !ALLOWED_SCHEMES.contains(scheme.toLowerCase()) || host == null) {
                return false;
            }
            if (uri.getUserInfo() != null) {
                return false;
            }
            InetAddress[] addresses = InetAddress.getAllByName(host);
            if (addresses.length == 0) {
                return false;
            }
            for (InetAddress addr : addresses) {
                if (addr.isLoopbackAddress()
                        || addr.isSiteLocalAddress()
                        || addr.isLinkLocalAddress()
                        || addr.isMulticastAddress()
                        || addr.isAnyLocalAddress()) {
                    return false;
                }
            }
            return true;
        } catch (Exception ex) {
            return false;
        }
    }

    private void sendWebhook(String url, String message, String link) {
        if (!isSafeOutboundUrl(url)) {
            log.warn("Skipped notification webhook because URL failed SSRF validation");
            return;
        }
        try {
            ObjectNode body = objectMapper.createObjectNode();
            // Compatible with both Slack ("text") and Discord ("content") incoming webhooks.
            if (url.contains("discord.com/api/webhooks")) {
                body.put("content", message);
            } else {
                body.put("text", message);
                body.put("url", link);
            }
            HttpRequest request = HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(5))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(body.toString()))
                    .build();
            httpClient.sendAsync(request, HttpResponse.BodyHandlers.discarding())
                    .exceptionally(ex -> {
                        log.debug("Notification webhook delivery failed: {}", ex.getMessage());
                        return null;
                    });
        } catch (Exception ex) {
            log.debug("Notification webhook dispatch failed: {}", ex.getMessage());
        }
    }

    private void sendTelegram(String botToken, String chatId, String message) {
        String url = "https://api.telegram.org/bot" + botToken + "/sendMessage";
        if (!isSafeOutboundUrl(url)) {
            return;
        }
        try {
            ObjectNode body = objectMapper.createObjectNode();
            body.put("chat_id", chatId);
            body.put("text", message);
            body.put("disable_web_page_preview", false);
            HttpRequest request = HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(5))
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(body.toString()))
                    .build();
            httpClient.sendAsync(request, HttpResponse.BodyHandlers.discarding())
                    .exceptionally(ex -> {
                        log.debug("Telegram notification delivery failed: {}", ex.getMessage());
                        return null;
                    });
        } catch (Exception ex) {
            log.debug("Telegram notification dispatch failed: {}", ex.getMessage());
        }
    }
}
