from __future__ import annotations

from uuid import UUID, uuid4

import pytest

from ai_workflow.config.settings import DEFAULT_CONTRACTS_ROOT
from ai_workflow.nodes.base import ExecutionContext, NodeResult
from ai_workflow.runtime.engine.engine import (
    WorkflowRunCompleted,
    WorkflowRunWaiting,
    approve_gated_node,
    regenerate_gated_node,
    run_workflow,
)
from ai_workflow.runtime.node_gate import (
    NodeGateRegistry,
    build_feedback_inputs,
    validate_edited_output,
)
from ai_workflow.runtime.persistence.checkpoint import InMemoryCheckpointer
from ai_workflow.runtime.registry import RuntimeRegistry


class _EchoChatExecutor:
    node_type = "ai.chat-model@1"

    def __init__(self) -> None:
        self.calls: list[dict] = []

    async def execute(self, context: ExecutionContext, config: dict, inputs: dict) -> NodeResult:
        del context, config
        self.calls.append(inputs)
        prompt = inputs.get("prompt", {})
        messages = prompt.get("messages") if isinstance(prompt, dict) else None
        if isinstance(messages, list) and messages:
            last = messages[-1].get("content", "")
            text = f"Revised #{len(self.calls)}: {last}"
        else:
            text = f"Draft #{len(self.calls)}: {prompt.get('text', '')}"
        return NodeResult(
            outputs={
                "response": {
                    "text": text,
                    "usage": {"prompt_tokens": 5, "completion_tokens": 7, "total_tokens": 12},
                }
            }
        )


class _PassPromptTemplateExecutor:
    node_type = "ai.prompt-template@1"

    async def execute(self, context: ExecutionContext, config: dict, inputs: dict) -> NodeResult:
        del context
        tpl = str(config.get("template", ""))
        vars_obj = inputs.get("variables", {})
        if isinstance(vars_obj, dict):
            for k, v in vars_obj.items():
                tpl = tpl.replace(f"{{{{{k}}}}}", str(v))
        return NodeResult(outputs={"text": {"text": tpl}})


class _InputExecutor:
    node_type = "data.input@1"

    async def execute(self, context: ExecutionContext, config: dict, inputs: dict) -> NodeResult:
        del config, inputs
        return NodeResult(outputs={"value": context.runtime.get("run_input", {})})


class _OutputExecutor:
    node_type = "data.output@1"

    async def execute(self, context: ExecutionContext, config: dict, inputs: dict) -> NodeResult:
        del context, config
        return NodeResult(outputs={"value": inputs.get("value", {})})


class _MergeExecutor:
    node_type = "control.merge@1"

    async def execute(self, context: ExecutionContext, config: dict, inputs: dict) -> NodeResult:
        del context, config
        return NodeResult(
            outputs={
                "value": {
                    "branch_a": inputs.get("branch_a"),
                    "branch_b": inputs.get("branch_b"),
                }
            }
        )


def _build_test_registry(chat_exec: _EchoChatExecutor) -> RuntimeRegistry:
    registry = RuntimeRegistry(contracts_root=DEFAULT_CONTRACTS_ROOT)
    registry.register_node(lambda: _InputExecutor(), node_type="data.input@1")
    registry.register_node(lambda: _OutputExecutor(), node_type="data.output@1")
    registry.register_node(lambda: _PassPromptTemplateExecutor(), node_type="ai.prompt-template@1")
    registry.register_node(lambda: chat_exec, node_type="ai.chat-model@1")
    registry.register_node(lambda: _MergeExecutor(), node_type="control.merge@1")
    return registry.build(strict_catalog=False)


def _parallel_workflow() -> dict:
    in_id = "00000000-0000-4000-8000-000000000001"
    ai_id = "00000000-0000-4000-8000-000000000002"
    br_id = "00000000-0000-4000-8000-000000000003"
    mg_id = "00000000-0000-4000-8000-000000000004"
    out_id = "00000000-0000-4000-8000-000000000005"
    return {
        "schema_version": "1.0",
        "workflow_id": "10000000-0000-4000-8000-000000000001",
        "name": "Parallel Gate Test",
        "input_schema": {"type": "object", "properties": {"text": {"type": "string"}}},
        "output_schema": {"type": "object", "additionalProperties": True},
        "nodes": [
            {"id": in_id, "type": "data.input@1", "position": {"x": 0, "y": 0}, "config": {}},
            {
                "id": ai_id,
                "type": "ai.chat-model@1",
                "position": {"x": 200, "y": 0},
                "config": {"model": "muse-ember-1.1"},
            },
            {
                "id": br_id,
                "type": "ai.prompt-template@1",
                "position": {"x": 200, "y": 150},
                "config": {"template": "Parallel: {{text}}"},
            },
            {
                "id": mg_id,
                "type": "control.merge@1",
                "position": {"x": 450, "y": 80},
                "config": {
                    "on_conflict": "reject",
                    "mappings": [
                        {"source_port": "branch_a", "source_path": "/", "target_path": "/a"},
                        {"source_port": "branch_b", "source_path": "/", "target_path": "/b"},
                    ],
                },
            },
            {"id": out_id, "type": "data.output@1", "position": {"x": 700, "y": 80}, "config": {}},
        ],
        "edges": [
            {
                "id": "20000000-0000-4000-8000-000000000001",
                "source_node_id": in_id,
                "source_port": "value",
                "target_node_id": ai_id,
                "target_port": "prompt",
            },
            {
                "id": "20000000-0000-4000-8000-000000000002",
                "source_node_id": in_id,
                "source_port": "value",
                "target_node_id": br_id,
                "target_port": "variables",
            },
            {
                "id": "20000000-0000-4000-8000-000000000003",
                "source_node_id": ai_id,
                "source_port": "response",
                "target_node_id": mg_id,
                "target_port": "branch_a",
            },
            {
                "id": "20000000-0000-4000-8000-000000000004",
                "source_node_id": br_id,
                "source_port": "text",
                "target_node_id": mg_id,
                "target_port": "branch_b",
            },
            {
                "id": "20000000-0000-4000-8000-000000000005",
                "source_node_id": mg_id,
                "source_port": "value",
                "target_node_id": out_id,
                "target_port": "value",
            },
        ],
        "execution_policy": {
            "timeout_seconds": 300,
            "max_node_executions": 50,
            "max_parallel_nodes": 4,
            "max_fan_out_items": 10,
            "max_task_seconds": 300,
            "max_provider_calls": 20,
            "max_artifact_bytes": 1048576,
            "default_retry": {
                "max_attempts": 1,
                "initial_backoff_ms": 10,
                "max_backoff_ms": 100,
                "multiplier": 2,
                "jitter": False,
            },
        },
    }


def test_build_feedback_inputs_for_all_ai_nodes() -> None:
    chat_in = build_feedback_inputs(
        "ai.chat-model@1",
        {"prompt": {"text": "Write hook"}},
        {"response": {"text": "Old hook"}},
        "Make it punchier",
    )
    msgs = chat_in["prompt"]["messages"]  # type: ignore[index]
    assert len(msgs) == 3
    assert msgs[1] == {"role": "assistant", "content": "Old hook"}
    assert "Make it punchier" in msgs[2]["content"]

    img_in = build_feedback_inputs(
        "ai.image-generate@1",
        {"prompt": {"text": "Sunset frame"}},
        {},
        "Warmer sky",
    )
    assert "Warmer sky" in img_in["prompt"]["text"]  # type: ignore[index]

    agent_in = build_feedback_inputs(
        "ai.agent@1",
        {"goal": {"text": "Research AI"}},
        {"response": {"text": "Initial brief"}},
        "Add bullet points",
    )
    assert "Add bullet points" in agent_in["goal"]["text"]  # type: ignore[index]

    with pytest.raises(ValueError, match="does not support"):
        build_feedback_inputs("action.http-request@1", {}, {}, "retry")


def test_validate_edited_output() -> None:
    ok = validate_edited_output("ai.chat-model@1", {"response": {"text": "Manual edit"}})
    assert ok["response"]["text"] == "Manual edit"  # type: ignore[index]

    with pytest.raises(ValueError, match="must include output port 'response'"):
        validate_edited_output("ai.chat-model@1", {"wrong": "shape"})

    with pytest.raises(ValueError, match="response.text as a string"):
        validate_edited_output("ai.chat-model@1", {"response": {"text": 123}})


@pytest.mark.asyncio
async def test_branch_local_hold_regenerate_and_approve_edit() -> None:
    chat = _EchoChatExecutor()
    registry = _build_test_registry(chat)
    checkpointer = InMemoryCheckpointer()
    gates = NodeGateRegistry()
    run_id = uuid4()
    gate_id = uuid4()
    ai_node_id = UUID("00000000-0000-4000-8000-000000000002")
    parallel_node_id = "00000000-0000-4000-8000-000000000003"
    workflow = _parallel_workflow()

    # Arm hold on AI node before run finishes.
    assert await gates.apply_hold(run_id, ai_node_id, gate_id=gate_id, revision=1, hold=True)

    outcome = await run_workflow(
        workflow,
        {"text": "AI Workflows"},
        registry=registry,
        run_id=run_id,
        checkpointer=checkpointer,
        node_gate_registry=gates,
    )

    assert isinstance(outcome, WorkflowRunWaiting)
    assert outcome.waiting_reason == "NODE_GATE"
    assert outcome.node_id == ai_node_id
    # Branch-local hold: independent parallel branch already executed!
    assert parallel_node_id in outcome.state.node_outputs
    assert outcome.state.node_outputs[parallel_node_id]["text"]["text"] == "Parallel: AI Workflows"

    # Regenerate with feedback creates v2 while staying in AWAITING_GATE.
    v2 = await regenerate_gated_node(
        run_id=run_id,
        node_id=ai_node_id,
        gate_id=gate_id,
        revision=2,
        feedback="Shorter please",
        definition=workflow,
        registry=registry,
        checkpointer=checkpointer,
        node_gate_registry=gates,
    )
    assert v2.version == 2
    assert v2.provenance == "ai_regenerated"
    assert "Shorter please" in v2.output["response"]["text"]  # type: ignore[index]

    versions = await gates.list_versions(run_id, ai_node_id)
    assert [v.version for v in versions] == [1, 2]

    # Approve with explicit human edit creates v3 and completes workflow!
    done = await approve_gated_node(
        run_id=run_id,
        node_id=ai_node_id,
        gate_id=gate_id,
        revision=3,
        selected_version=None,
        edited_output={"response": {"text": "Final Human Script"}},
        definition=workflow,
        registry=registry,
        checkpointer=checkpointer,
        node_gate_registry=gates,
    )

    assert isinstance(done, WorkflowRunCompleted)
    assert done.output["branch_a"]["text"] == "Final Human Script"  # type: ignore[index]
    assert done.output["branch_b"]["text"] == "Parallel: AI Workflows"  # type: ignore[index]
    versions_after = await gates.list_versions(run_id, ai_node_id)
    assert [v.provenance for v in versions_after] == [
        "ai_generated",
        "ai_regenerated",
        "human_edited",
    ]
