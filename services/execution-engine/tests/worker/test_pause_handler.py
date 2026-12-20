from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from ai_workflow.config.settings import Settings
from ai_workflow.messaging.inbox import ClaimResult
from ai_workflow.runtime.cancel import CancelRegistry
from ai_workflow.runtime.engine.engine import WorkflowRunCompleted, WorkflowRunPaused
from ai_workflow.runtime.pause import PauseRegistry
from ai_workflow.runtime.registry.bootstrap import build_runner_registry
from ai_workflow.worker.handler import ExecutionCommandHandler


def _pause_envelope(
    *,
    message_type: str,
    run_id: str,
    pause_id: str,
    revision: int,
) -> bytes:
    return json.dumps(
        {
            "message_id": str(uuid4()),
            "message_type": message_type,
            "schema_version": "1.0",
            "occurred_at": "2026-07-24T13:05:00Z",
            "correlation_id": run_id,
            "causation_id": None,
            "idempotency_key": f"{message_type}:{run_id}:{revision}",
            "tenant": {
                "workspace_id": "55555555-5555-4555-8555-555555555501",
                "project_id": "66666666-6666-4666-8666-666666666601",
            },
            "subject": {
                "workflow_id": "11111111-1111-4111-8111-111111111101",
                "workflow_version_id": "22222222-2222-4222-8222-222222222201",
                "run_id": run_id,
            },
            "sequence": None,
            "payload": {
                "pause_id": pause_id,
                "revision": revision,
                "requested_by": "99999999-9999-4999-8999-999999999901",
            },
        }
    ).encode("utf-8")


@pytest.mark.asyncio
async def test_handler_pause_and_unpause_emit_events_and_resume(
    test_settings: Settings,
    repo_contracts_root: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    pool = MagicMock()
    channel = MagicMock()
    registry = build_runner_registry(repo_contracts_root)
    pauses = PauseRegistry()

    handler = ExecutionCommandHandler(
        settings=test_settings,
        pool=pool,
        channel=channel,
        registry=registry,
        cancel_registry=CancelRegistry(),
        pause_registry=pauses,
    )
    handler._inbox = MagicMock()
    handler._inbox.claim = AsyncMock(return_value=ClaimResult.NEW)
    handler._inbox.mark_completed = AsyncMock()
    handler._acquire_lease = AsyncMock()
    handler._release_lease = AsyncMock()
    handler._load_definition_from_checkpoint = AsyncMock(return_value={"id": "wf"})

    publisher = MagicMock()
    publisher.publish_execution_paused = AsyncMock(return_value=2)
    publisher.publish_execution_unpaused = AsyncMock(return_value=3)
    publisher.publish_execution_completed = AsyncMock(return_value=4)

    state = MagicMock()
    state.runtime = {"_manual_pause": {"pause_id": "x", "revision": 1}}
    checkpointer = MagicMock()
    checkpointer.load = AsyncMock(return_value=state)
    checkpointer.save = AsyncMock()

    import ai_workflow.worker.handler as handler_module

    monkeypatch.setattr(handler_module, "PostgresCheckpointer", MagicMock(return_value=checkpointer))
    monkeypatch.setattr(handler_module, "EventPublisher", MagicMock(return_value=publisher))
    monkeypatch.setattr(handler_module, "get_interrupt", MagicMock(return_value=None))

    run_id = str(uuid4())
    pause_id = str(uuid4())
    await handler.handle(
        _pause_envelope(message_type="execution.pause", run_id=run_id, pause_id=pause_id, revision=1)
    )
    saved_pause = await pauses.get(uuid4() if False else __import__("uuid").UUID(run_id))
    assert saved_pause is not None and saved_pause.requested is True

    monkeypatch.setattr(
        handler_module,
        "continue_workflow_from_checkpoint",
        AsyncMock(return_value=WorkflowRunCompleted(__import__("uuid").UUID(run_id), {"ok": True}, state)),
    )

    await handler.handle(
        _pause_envelope(message_type="execution.unpause", run_id=run_id, pause_id=pause_id, revision=2)
    )
    publisher.publish_execution_unpaused.assert_awaited_once()
    publisher.publish_execution_completed.assert_awaited_once_with(outputs={"ok": True})

    # Verify _publish_outcome handles WorkflowRunPaused without raising
    await handler_module._publish_outcome(
        publisher,
        WorkflowRunPaused(__import__("uuid").UUID(run_id), __import__("uuid").UUID(pause_id), 1, state),
    )
    publisher.publish_execution_paused.assert_awaited_once()
