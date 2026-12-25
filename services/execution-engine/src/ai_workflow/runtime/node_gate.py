from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from typing import TYPE_CHECKING, Literal
from uuid import UUID

from ai_workflow.contracts.common.types import JsonValue
from ai_workflow.security.redaction import redact_value

if TYPE_CHECKING:
    import asyncpg

GateState = Literal["NONE", "HOLD_REQUESTED", "AWAITING_GATE", "RELEASED"]
Provenance = Literal["ai_generated", "ai_regenerated", "human_edited"]

GATEABLE_AI_NODE_TYPES: frozenset[str] = frozenset(
    {
        "ai.chat-model@1",
        "ai.agent@1",
        "ai.image-generate@1",
    }
)

REQUIRED_OUTPUT_PORT_BY_TYPE: dict[str, str] = {
    "ai.chat-model@1": "response",
    "ai.agent@1": "response",
    "ai.image-generate@1": "image",
}


def is_gateable_ai_node(node_type: str) -> bool:
    return node_type in GATEABLE_AI_NODE_TYPES


def extract_usage(outputs: dict[str, JsonValue]) -> dict[str, JsonValue] | None:
    resp = outputs.get("response")
    if isinstance(resp, dict):
        usage = resp.get("usage")
        if isinstance(usage, dict):
            return usage
    return None


def validate_edited_output(
    node_type: str,
    edited_output: dict[str, JsonValue],
) -> dict[str, JsonValue]:
    if not isinstance(edited_output, dict):
        raise ValueError("Edited output must be a JSON object")
    required_port = REQUIRED_OUTPUT_PORT_BY_TYPE.get(node_type)
    if required_port and required_port not in edited_output:
        raise ValueError(
            f"Edited output for {node_type} must include output port '{required_port}'"
        )
    if required_port == "response":
        resp = edited_output.get("response")
        if not isinstance(resp, dict) or not isinstance(resp.get("text"), str):
            raise ValueError(
                f"Edited output for {node_type} must have response.text as a string"
            )
    return edited_output


def build_feedback_inputs(
    node_type: str,
    upstream_inputs: dict[str, JsonValue],
    previous_output: dict[str, JsonValue],
    feedback: str,
) -> dict[str, JsonValue]:
    """Inject user feedback as a transient refinement turn without mutating the graph."""
    cleaned_feedback = feedback.strip()
    if not cleaned_feedback:
        raise ValueError("Feedback must not be empty")

    updated = dict(upstream_inputs)
    prev_text = ""
    resp = previous_output.get("response")
    if isinstance(resp, dict) and isinstance(resp.get("text"), str):
        prev_text = resp["text"]

    if node_type == "ai.chat-model@1":
        raw_prompt = updated.get("prompt")
        prompt_obj: dict[str, JsonValue] = dict(raw_prompt) if isinstance(raw_prompt, dict) else {}
        base_messages = prompt_obj.get("messages")
        messages: list[JsonValue] = []
        if isinstance(base_messages, list) and base_messages:
            messages.extend(base_messages)
        elif isinstance(prompt_obj.get("text"), str) and prompt_obj["text"]:
            messages.append({"role": "user", "content": prompt_obj["text"]})
        if prev_text:
            messages.append({"role": "assistant", "content": prev_text})
        messages.append(
            {
                "role": "user",
                "content": (
                    "Please revise your previous output based on this feedback:\n"
                    f"{cleaned_feedback}"
                ),
            }
        )
        prompt_obj["messages"] = messages
        updated["prompt"] = prompt_obj
        return updated

    if node_type == "ai.image-generate@1":
        raw_prompt = updated.get("prompt")
        if isinstance(raw_prompt, dict):
            prompt_obj = dict(raw_prompt)
            base_text = str(prompt_obj.get("text") or prompt_obj.get("prompt") or "")
            prompt_obj["text"] = f"{base_text}\n\nRevision feedback: {cleaned_feedback}".strip()
            updated["prompt"] = prompt_obj
        else:
            base_text = str(raw_prompt or "")
            prompt_text = f"{base_text}\n\nRevision feedback: {cleaned_feedback}".strip()
            updated["prompt"] = {"text": prompt_text}
        return updated

    if node_type == "ai.agent@1":
        raw_goal = updated.get("goal")
        goal_obj: dict[str, JsonValue] = dict(raw_goal) if isinstance(raw_goal, dict) else {}
        base_text = str(goal_obj.get("text") or "")
        parts = [p for p in [base_text] if p]
        if prev_text:
            parts.append(f"Previous draft:\n{prev_text}")
        parts.append(f"Revise based on feedback:\n{cleaned_feedback}")
        goal_obj["text"] = "\n\n".join(parts)
        updated["goal"] = goal_obj
        return updated

    raise ValueError(f"Node type {node_type} does not support AI gate feedback regeneration")


@dataclass(frozen=True, slots=True)
class NodeGateState:
    gate_id: UUID
    revision: int
    hold_requested: bool
    gate_state: GateState
    active_version: int


@dataclass(frozen=True, slots=True)
class NodeOutputVersion:
    run_id: UUID
    node_id: UUID
    version: int
    node_type: str
    output: dict[str, JsonValue]
    upstream_inputs: dict[str, JsonValue]
    feedback: str | None
    provenance: Provenance
    usage: dict[str, JsonValue] | None
    duration_ms: int | None


class NodeGateRegistry:
    """Versioned per-node Live AI Gate registry with draft output history."""

    def __init__(self, pool: asyncpg.Pool | None = None) -> None:
        self._pool = pool
        self._lock = asyncio.Lock()
        self._gates: dict[tuple[UUID, UUID], NodeGateState] = {}
        self._versions: dict[tuple[UUID, UUID], list[NodeOutputVersion]] = {}

    async def apply_hold(
        self,
        run_id: UUID,
        node_id: UUID,
        *,
        gate_id: UUID,
        revision: int,
        hold: bool,
    ) -> bool:
        if revision < 1:
            raise ValueError("Gate revision must be positive")
        next_state: GateState = "HOLD_REQUESTED" if hold else "NONE"
        if self._pool is None:
            async with self._lock:
                key = (run_id, node_id)
                current = self._gates.get(key)
                if current is not None and revision <= current.revision:
                    return False
                if current is not None and current.gate_state in {"AWAITING_GATE", "RELEASED"}:
                    # Keep awaiting/released status; only flip hold_requested if still awaiting.
                    if current.gate_state == "RELEASED":
                        return False
                    next_state = current.gate_state
                self._gates[key] = NodeGateState(
                    gate_id=gate_id,
                    revision=revision,
                    hold_requested=hold,
                    gate_state=next_state,
                    active_version=current.active_version if current else 1,
                )
                return True

        async with self._pool.acquire() as conn:
            row = await conn.fetchrow(
                """
                INSERT INTO ee.node_gate_requests
                    (run_id, node_id, gate_id, revision, hold_requested, gate_state, active_version)
                VALUES ($1, $2, $3, $4, $5, $6, 1)
                ON CONFLICT (run_id, node_id) DO UPDATE
                SET gate_id = EXCLUDED.gate_id,
                    revision = EXCLUDED.revision,
                    hold_requested = EXCLUDED.hold_requested,
                    gate_state = CASE
                        WHEN ee.node_gate_requests.gate_state = 'AWAITING_GATE'
                            THEN 'AWAITING_GATE'
                        ELSE EXCLUDED.gate_state
                    END,
                    updated_at = NOW()
                WHERE EXCLUDED.revision > ee.node_gate_requests.revision
                  AND ee.node_gate_requests.gate_state <> 'RELEASED'
                RETURNING run_id
                """,
                run_id,
                node_id,
                gate_id,
                revision,
                hold,
                next_state,
            )
        return row is not None

    async def get(self, run_id: UUID, node_id: UUID) -> NodeGateState | None:
        if self._pool is None:
            async with self._lock:
                return self._gates.get((run_id, node_id))
        async with self._pool.acquire() as conn:
            row = await conn.fetchrow(
                """
                SELECT gate_id, revision, hold_requested, gate_state, active_version
                FROM ee.node_gate_requests
                WHERE run_id = $1 AND node_id = $2
                """,
                run_id,
                node_id,
            )
        if row is None:
            return None
        return NodeGateState(
            gate_id=row["gate_id"],
            revision=int(row["revision"]),
            hold_requested=bool(row["hold_requested"]),
            gate_state=row["gate_state"],
            active_version=int(row["active_version"]),
        )

    async def mark_awaiting(
        self,
        run_id: UUID,
        node_id: UUID,
        *,
        gate_id: UUID,
        revision: int,
        active_version: int,
    ) -> None:
        if self._pool is None:
            async with self._lock:
                self._gates[(run_id, node_id)] = NodeGateState(
                    gate_id=gate_id,
                    revision=max(revision, 1),
                    hold_requested=True,
                    gate_state="AWAITING_GATE",
                    active_version=active_version,
                )
            return
        async with self._pool.acquire() as conn:
            await conn.execute(
                """
                INSERT INTO ee.node_gate_requests
                    (run_id, node_id, gate_id, revision, hold_requested, gate_state, active_version)
                VALUES ($1, $2, $3, $4, TRUE, 'AWAITING_GATE', $5)
                ON CONFLICT (run_id, node_id) DO UPDATE
                SET gate_id = EXCLUDED.gate_id,
                    revision = GREATEST(ee.node_gate_requests.revision, EXCLUDED.revision),
                    hold_requested = TRUE,
                    gate_state = 'AWAITING_GATE',
                    active_version = EXCLUDED.active_version,
                    updated_at = NOW()
                """,
                run_id,
                node_id,
                gate_id,
                max(revision, 1),
                active_version,
            )

    async def mark_released(
        self,
        run_id: UUID,
        node_id: UUID,
        *,
        gate_id: UUID,
        revision: int,
        active_version: int,
    ) -> None:
        if self._pool is None:
            async with self._lock:
                self._gates[(run_id, node_id)] = NodeGateState(
                    gate_id=gate_id,
                    revision=max(revision, 1),
                    hold_requested=False,
                    gate_state="RELEASED",
                    active_version=active_version,
                )
            return
        async with self._pool.acquire() as conn:
            await conn.execute(
                """
                INSERT INTO ee.node_gate_requests
                    (run_id, node_id, gate_id, revision, hold_requested, gate_state, active_version)
                VALUES ($1, $2, $3, $4, FALSE, 'RELEASED', $5)
                ON CONFLICT (run_id, node_id) DO UPDATE
                SET revision = GREATEST(ee.node_gate_requests.revision, EXCLUDED.revision),
                    hold_requested = FALSE,
                    gate_state = 'RELEASED',
                    active_version = EXCLUDED.active_version,
                    updated_at = NOW()
                """,
                run_id,
                node_id,
                gate_id,
                max(revision, 1),
                active_version,
            )

    async def record_version(
        self,
        run_id: UUID,
        node_id: UUID,
        *,
        node_type: str,
        output: dict[str, JsonValue],
        upstream_inputs: dict[str, JsonValue],
        feedback: str | None = None,
        provenance: Provenance,
        usage: dict[str, JsonValue] | None = None,
        duration_ms: int | None = None,
    ) -> NodeOutputVersion:
        redacted_out = redact_value(output)
        redacted_in = redact_value(upstream_inputs)
        safe_out = redacted_out if isinstance(redacted_out, dict) else {"value": redacted_out}
        safe_in = redacted_in if isinstance(redacted_in, dict) else {}
        safe_usage = redact_value(usage) if isinstance(usage, dict) else None

        if self._pool is None:
            async with self._lock:
                key = (run_id, node_id)
                existing = self._versions.setdefault(key, [])
                version = len(existing) + 1
                record = NodeOutputVersion(
                    run_id=run_id,
                    node_id=node_id,
                    version=version,
                    node_type=node_type,
                    output=safe_out,
                    upstream_inputs=safe_in,
                    feedback=feedback,
                    provenance=provenance,
                    usage=safe_usage if isinstance(safe_usage, dict) else None,
                    duration_ms=duration_ms,
                )
                existing.append(record)
                gate = self._gates.get(key)
                if gate is not None:
                    self._gates[key] = NodeGateState(
                        gate_id=gate.gate_id,
                        revision=gate.revision,
                        hold_requested=gate.hold_requested,
                        gate_state=gate.gate_state,
                        active_version=version,
                    )
                return record

        async with self._pool.acquire() as conn:
            async with conn.transaction():
                next_ver = await conn.fetchval(
                    """
                    SELECT COALESCE(MAX(version), 0) + 1
                    FROM ee.node_output_versions
                    WHERE run_id = $1 AND node_id = $2
                    """,
                    run_id,
                    node_id,
                )
                version = int(next_ver or 1)
                await conn.execute(
                    """
                    INSERT INTO ee.node_output_versions (
                        run_id, node_id, version, node_type,
                        output_json, upstream_inputs_json, feedback,
                        provenance, usage_json, duration_ms
                    )
                    VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9::jsonb, $10)
                    """,
                    run_id,
                    node_id,
                    version,
                    node_type,
                    json.dumps(safe_out),
                    json.dumps(safe_in),
                    feedback,
                    provenance,
                    json.dumps(safe_usage) if isinstance(safe_usage, dict) else None,
                    duration_ms,
                )
                await conn.execute(
                    """
                    UPDATE ee.node_gate_requests
                    SET active_version = $3, updated_at = NOW()
                    WHERE run_id = $1 AND node_id = $2
                    """,
                    run_id,
                    node_id,
                    version,
                )
        return NodeOutputVersion(
            run_id=run_id,
            node_id=node_id,
            version=version,
            node_type=node_type,
            output=safe_out,
            upstream_inputs=safe_in,
            feedback=feedback,
            provenance=provenance,
            usage=safe_usage if isinstance(safe_usage, dict) else None,
            duration_ms=duration_ms,
        )

    async def get_version(
        self, run_id: UUID, node_id: UUID, version: int
    ) -> NodeOutputVersion | None:
        if self._pool is None:
            async with self._lock:
                items = self._versions.get((run_id, node_id), [])
                return next((v for v in items if v.version == version), None)
        async with self._pool.acquire() as conn:
            row = await conn.fetchrow(
                """
                SELECT run_id, node_id, version, node_type, output_json,
                       upstream_inputs_json, feedback, provenance, usage_json, duration_ms
                FROM ee.node_output_versions
                WHERE run_id = $1 AND node_id = $2 AND version = $3
                """,
                run_id,
                node_id,
                version,
            )
        if row is None:
            return None
        return _row_to_version(row)

    async def list_versions(self, run_id: UUID, node_id: UUID) -> list[NodeOutputVersion]:
        if self._pool is None:
            async with self._lock:
                return list(self._versions.get((run_id, node_id), []))
        async with self._pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT run_id, node_id, version, node_type, output_json,
                       upstream_inputs_json, feedback, provenance, usage_json, duration_ms
                FROM ee.node_output_versions
                WHERE run_id = $1 AND node_id = $2
                ORDER BY version ASC
                """,
                run_id,
                node_id,
            )
        return [_row_to_version(r) for r in rows]


def _decode_json_dict(raw: object) -> dict[str, JsonValue]:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
            return parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            return {}
    return {}


def _row_to_version(row: object) -> NodeOutputVersion:
    r = row  # type: ignore[assignment]
    usage_raw = r["usage_json"]
    usage = _decode_json_dict(usage_raw) if usage_raw is not None else None
    return NodeOutputVersion(
        run_id=r["run_id"],
        node_id=r["node_id"],
        version=int(r["version"]),
        node_type=str(r["node_type"]),
        output=_decode_json_dict(r["output_json"]),
        upstream_inputs=_decode_json_dict(r["upstream_inputs_json"]),
        feedback=r["feedback"],
        provenance=r["provenance"],
        usage=usage,
        duration_ms=int(r["duration_ms"]) if r["duration_ms"] is not None else None,
    )
