package com.example.aiworkflow.execution.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.example.aiworkflow.approval.persistence.ApprovalRequestRepository;
import com.example.aiworkflow.audit.application.AuditService;
import com.example.aiworkflow.dataset.application.DocumentProjector;
import com.example.aiworkflow.execution.persistence.ExecutionEntity;
import com.example.aiworkflow.execution.persistence.ExecutionEventRepository;
import com.example.aiworkflow.execution.persistence.ExecutionRepository;
import com.example.aiworkflow.execution.persistence.NodeExecutionRepository;
import com.example.aiworkflow.execution.persistence.NodeExecutionVersionRepository;
import com.example.aiworkflow.messaging.envelope.EnvelopeFactory;
import com.example.aiworkflow.messaging.inbox.ConsumedMessageRepository;
import com.example.aiworkflow.messaging.outbox.OutboxWriter;
import com.example.aiworkflow.observability.AiwMetrics;
import com.example.aiworkflow.project.application.ProjectService;
import com.example.aiworkflow.project.persistence.ProjectEntity;
import com.example.aiworkflow.task.application.ArtifactProjectionService;
import com.example.aiworkflow.task.application.TaskProjector;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class ExecutionPauseTest {

    @Mock
    ExecutionRepository executions;

    @Mock
    ExecutionEventRepository events;

    @Mock
    NodeExecutionRepository nodes;

    @Mock
    ProjectService projects;

    @Mock
    OutboxWriter outbox;

    @Mock
    AuditService audit;

    @Mock
    ExecutionSseHub sse;

    @Mock
    ConsumedMessageRepository inbox;

    private final ObjectMapper mapper = new ObjectMapper();
    private final Clock clock = Clock.fixed(Instant.parse("2026-07-24T13:05:00Z"), ZoneOffset.UTC);

    private ExecutionService executionService;
    private ExecutionProjector projector;

    @BeforeEach
    void setup() {
        NodeExecutionVersionRepository nodeVersions = mock(NodeExecutionVersionRepository.class);
        executionService = new ExecutionService(
                projects,
                null,
                null,
                null,
                executions,
                nodes,
                nodeVersions,
                events,
                null,
                null,
                new EnvelopeFactory(mapper),
                outbox,
                sse,
                audit,
                mock(AiwMetrics.class),
                mapper,
                clock);
        projector = new ExecutionProjector(
                inbox,
                executions,
                events,
                nodes,
                nodeVersions,
                mock(ApprovalRequestRepository.class),
                mock(DocumentProjector.class),
                mock(TaskProjector.class),
                mock(ArtifactProjectionService.class),
                sse,
                clock);
    }

    @Test
    void pauseAndUnpauseEnqueueOutboxCommandsAndProjectEvents() {
        UUID userId = UUID.randomUUID();
        UUID projectId = UUID.randomUUID();
        UUID runId = UUID.randomUUID();

        ExecutionEntity run = new ExecutionEntity();
        run.setId(runId);
        run.setWorkspaceId(UUID.randomUUID());
        run.setProjectId(projectId);
        run.setWorkflowId(UUID.randomUUID());
        run.setMode("published");
        run.setStatus("RUNNING");
        run.setPauseState("ACTIVE");
        run.setPauseRevision(0);
        run.setCreatedAt(clock.instant());
        run.setUpdatedAt(clock.instant());

        when(projects.requireMember(userId, projectId)).thenReturn(new ProjectEntity());
        when(executions.findByIdAndProjectId(runId, projectId)).thenReturn(Optional.of(run));

        var pausedSummary = executionService.pause(userId, projectId, runId);
        assertThat(pausedSummary.pauseState()).isEqualTo("PAUSING");
        assertThat(pausedSummary.pauseId()).isNotNull();
        assertThat(run.getPauseRevision()).isEqualTo(1);
        verify(outbox).enqueue(eq("execution"), eq(runId), eq("execution.pause"), any());

        UUID pauseId = pausedSummary.pauseId();
        when(executions.findById(runId)).thenReturn(Optional.of(run));
        ObjectNode pausedEvent = mapper.createObjectNode();
        pausedEvent.put("message_id", UUID.randomUUID().toString());
        pausedEvent.put("message_type", "execution.paused");
        pausedEvent.put("sequence", 2);
        pausedEvent.put("occurred_at", clock.instant().toString());
        pausedEvent.putObject("subject").put("run_id", runId.toString());
        pausedEvent.putObject("payload")
                .put("pause_id", pauseId.toString())
                .put("revision", 1)
                .put("pause_state", "PAUSED");

        assertThat(projector.apply(pausedEvent)).isEqualTo(ExecutionProjector.Result.APPLIED);
        assertThat(run.getPauseState()).isEqualTo("PAUSED");

        var unpausedSummary = executionService.unpause(userId, projectId, runId);
        assertThat(unpausedSummary.pauseState()).isEqualTo("UNPAUSING");
        assertThat(run.getPauseRevision()).isEqualTo(2);
        verify(outbox).enqueue(eq("execution"), eq(runId), eq("execution.unpause"), any());

        ObjectNode unpausedEvent = mapper.createObjectNode();
        unpausedEvent.put("message_id", UUID.randomUUID().toString());
        unpausedEvent.put("message_type", "execution.unpaused");
        unpausedEvent.put("sequence", 3);
        unpausedEvent.put("occurred_at", clock.instant().toString());
        unpausedEvent.putObject("subject").put("run_id", runId.toString());
        unpausedEvent.putObject("payload")
                .put("pause_id", pauseId.toString())
                .put("revision", 2)
                .put("pause_state", "ACTIVE");

        assertThat(projector.apply(unpausedEvent)).isEqualTo(ExecutionProjector.Result.APPLIED);
        assertThat(run.getPauseState()).isEqualTo("ACTIVE");
    }
}
