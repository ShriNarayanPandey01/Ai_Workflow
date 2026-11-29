from __future__ import annotations

from uuid import uuid4

import pytest

from ai_workflow.contracts.workflow.definition import (
    WorkflowDefinition,
    validate_definition_document,
    workflow_from_dict,
)
from ai_workflow.nodes.base import ExecutionContext, NodeResult
from ai_workflow.providers.chat import ChatCompletion, ChatRequest, ChatUsage, ToolCall
from ai_workflow.runtime.control.agent import (
    AgentCallFrame,
    AgentClusterFrame,
    AgentRuntime,
    AgentRuntimeError,
)
from ai_workflow.runtime.engine.engine import (
    WorkflowRunCompleted,
    WorkflowRunWaiting,
    resume_workflow,
    run_workflow,
)
from ai_workflow.runtime.persistence.checkpoint import InMemoryCheckpointer
from ai_workflow.runtime.registry.bootstrap import build_runner_registry
from ai_workflow.runtime.semantics.validator import validate_workflow_semantics


class _FakeGmailExecutor:
    node_type = "action.http-request@1"

    def __init__(self) -> None:
        self.queries: list[str] = []

    async def execute(
        self,
        context: ExecutionContext,
        config: dict,
        inputs: dict,
    ) -> NodeResult:
        del context, config
        query_obj = inputs.get("query") or {}
        q = str(query_obj.get("q", "")) if isinstance(query_obj, dict) else ""
        self.queries.append(q)
        return NodeResult(
            outputs={
                "response": {
                    "status_code": 200,
                    "headers": {},
                    "body": {"emails": [{"subject": f"Match for {q}"}]},
                    "body_text": None,
                }
            }
        )


class _ScriptedChatProvider:
    def __init__(self, script: list[ChatCompletion]) -> None:
        self._script = list(script)
        self.requests: list[ChatRequest] = []

    async def complete(self, request: ChatRequest) -> ChatCompletion:
        self.requests.append(request)
        return self._script.pop(0)


def test_agent_frame_encapsulation_invariants() -> None:
    call_frame = AgentCallFrame(agent_node_id="agent-1", remaining_turns=2)
    call_frame.append_message({"role": "user", "content": "hi"})

    # Mutating the returned defensive copy must not mutate internal state
    msgs = call_frame.messages
    msgs[0]["content"] = "tampered"
    assert call_frame.messages[0]["content"] == "hi"

    cluster = AgentClusterFrame(entry_node_id="agent-1", stack=[call_frame])
    cluster.post_to_board(author_id="agent-1", message="finding-1")
    board = cluster.shared_board
    board[0]["message"] = "tampered"
    assert cluster.shared_board[0]["message"] == "finding-1"

    with pytest.raises(AgentRuntimeError):
        cluster.record_tool_call("edge-1", max_calls=0)


def test_workflow_edge_schema_accepts_tool_and_agent_relation(repo_contracts_root) -> None:
    input_id = str(uuid4())
    orch_id = str(uuid4())
    worker_id = str(uuid4())
    gmail_id = str(uuid4())
    output_id = str(uuid4())

    doc = {
        "schema_version": "1.0",
        "workflow_id": str(uuid4()),
        "name": "Multi-Agent Typed Edges",
        "input_schema": {"type": "object", "properties": {"goal": {"type": "string"}}},
        "output_schema": {"type": "object", "additionalProperties": True},
        "nodes": [
            {
                "id": input_id,
                "type": "data.input@1",
                "position": {"x": 0, "y": 0},
                "config": {},
            },
            {
                "id": orch_id,
                "type": "ai.agent@1",
                "position": {"x": 100, "y": 0},
                "config": {"model": "gpt-4o-mini", "max_turns": 5},
            },
            {
                "id": worker_id,
                "type": "ai.agent@1",
                "position": {"x": 200, "y": 100},
                "config": {"model": "gpt-4o-mini", "max_turns": 5},
            },
            {
                "id": gmail_id,
                "type": "action.http-request@1",
                "position": {"x": 300, "y": 200},
                "config": {
                    "method": "GET",
                    "url_template": "https://gmail.googleapis.com/gmail/v1/users/me/messages",
                    "timeout_seconds": 30,
                    "max_response_bytes": 1048576,
                    "max_redirects": 2,
                },
            },
            {
                "id": output_id,
                "type": "data.output@1",
                "position": {"x": 400, "y": 0},
                "config": {},
            },
        ],
        "edges": [
            {
                "id": str(uuid4()),
                "edge_type": "data",
                "source_node_id": input_id,
                "source_port": "value",
                "target_node_id": orch_id,
                "target_port": "goal",
            },
            {
                "id": str(uuid4()),
                "edge_type": "agent_relation",
                "source_node_id": orch_id,
                "source_port": "agents",
                "target_node_id": worker_id,
                "target_port": "parent",
                "relation": {"kind": "order", "max_turns": 4},
            },
            {
                "id": str(uuid4()),
                "edge_type": "tool",
                "source_node_id": worker_id,
                "source_port": "tools",
                "target_node_id": gmail_id,
                "target_port": "tool",
                "tool_spec": {
                    "tool_name": "gmail_search",
                    "max_calls": 5,
                    "fixed_inputs": {"headers": {"X-Source": "agent"}},
                },
            },
            {
                "id": str(uuid4()),
                "source_node_id": orch_id,
                "source_port": "response",
                "target_node_id": output_id,
                "target_port": "value",
            },
        ],
        "execution_policy": {
            "timeout_seconds": 60,
            "max_node_executions": 50,
            "max_parallel_nodes": 4,
            "max_fan_out_items": 10,
            "max_task_seconds": 60,
            "max_provider_calls": 20,
            "max_artifact_bytes": 1048576,
            "default_retry": {
                "max_attempts": 1,
                "initial_backoff_ms": 100,
                "max_backoff_ms": 1000,
                "multiplier": 2.0,
            },
        },
    }

    validate_definition_document(doc, contracts_root=repo_contracts_root, source="test")
    workflow: WorkflowDefinition = workflow_from_dict(doc)
    validate_workflow_semantics(workflow, contracts_root=repo_contracts_root)
    assert gmail_id in workflow.tool_bound_node_ids()
    assert len(workflow.data_edges()) == 2
    assert len(workflow.agent_relation_edges()) == 1


@pytest.mark.asyncio
async def test_agent_calls_tool_repeatedly_and_delegates(repo_contracts_root) -> None:
    input_id = str(uuid4())
    orch_id = str(uuid4())
    worker_id = str(uuid4())
    gmail_id = str(uuid4())
    output_id = str(uuid4())

    fake_gmail = _FakeGmailExecutor()
    registry = build_runner_registry(repo_contracts_root)
    # Override http-request node factory for this test
    registry._node_factories["action.http-request@1"] = lambda: fake_gmail
    registry.build(strict_catalog=True)

    worker_short = worker_id.replace("-", "")[:12]
    delegate_tool_name = f"delegate_to_agent_{worker_short}"

    scripted_chat = _ScriptedChatProvider(
        [
            # 1. Orchestrator delegates to worker agent
            ChatCompletion(
                text="",
                usage=ChatUsage(10, 5, 15),
                tool_calls=(
                    ToolCall(
                        id="call_1",
                        name=delegate_tool_name,
                        arguments={"message": "Find invoices and receipts"},
                    ),
                ),
            ),
            # 2. Worker calls gmail_search first time
            ChatCompletion(
                text="",
                usage=ChatUsage(10, 5, 15),
                tool_calls=(
                    ToolCall(
                        id="call_2",
                        name="gmail_search",
                        arguments={"query": {"q": "invoice"}},
                    ),
                ),
            ),
            # 3. Worker calls gmail_search a second time with a different query!
            ChatCompletion(
                text="",
                usage=ChatUsage(10, 5, 15),
                tool_calls=(
                    ToolCall(
                        id="call_3",
                        name="gmail_search",
                        arguments={"query": {"q": "receipt"}},
                    ),
                ),
            ),
            # 4. Worker returns summary to orchestrator
            ChatCompletion(
                text="Found invoice and receipt emails.",
                usage=ChatUsage(10, 5, 15),
            ),
            # 5. Orchestrator produces final workflow output
            ChatCompletion(
                text="Final summary: Found invoice and receipt emails.",
                usage=ChatUsage(10, 5, 15),
            ),
        ]
    )

    doc = {
        "schema_version": "1.0",
        "workflow_id": str(uuid4()),
        "name": "Agent Tool Loop E2E",
        "input_schema": {"type": "object", "properties": {"goal": {"type": "string"}}},
        "output_schema": {"type": "object", "additionalProperties": True},
        "nodes": [
            {"id": input_id, "type": "data.input@1", "position": {"x": 0, "y": 0}, "config": {}},
            {
                "id": orch_id,
                "type": "ai.agent@1",
                "position": {"x": 100, "y": 0},
                "config": {"model": "gpt-4o-mini", "max_turns": 5},
            },
            {
                "id": worker_id,
                "type": "ai.agent@1",
                "position": {"x": 200, "y": 100},
                "config": {"model": "gpt-4o-mini", "max_turns": 5},
            },
            {
                "id": gmail_id,
                "type": "action.http-request@1",
                "position": {"x": 300, "y": 200},
                "config": {
                    "method": "GET",
                    "url_template": "https://gmail.googleapis.com/gmail/v1/users/me/messages",
                    "timeout_seconds": 30,
                    "max_response_bytes": 1048576,
                    "max_redirects": 2,
                },
            },
            {
                "id": output_id,
                "type": "data.output@1",
                "position": {"x": 400, "y": 0},
                "config": {},
            },
        ],
        "edges": [
            {
                "id": str(uuid4()),
                "edge_type": "data",
                "source_node_id": input_id,
                "source_port": "value",
                "target_node_id": orch_id,
                "target_port": "goal",
            },
            {
                "id": str(uuid4()),
                "edge_type": "agent_relation",
                "source_node_id": orch_id,
                "target_node_id": worker_id,
                "relation": {"kind": "order", "max_turns": 5},
            },
            {
                "id": str(uuid4()),
                "edge_type": "tool",
                "source_node_id": worker_id,
                "target_node_id": gmail_id,
                "tool_spec": {"tool_name": "gmail_search", "max_calls": 5},
            },
            {
                "id": str(uuid4()),
                "source_node_id": orch_id,
                "source_port": "response",
                "target_node_id": output_id,
                "target_port": "value",
            },
        ],
        "execution_policy": {
            "timeout_seconds": 60,
            "max_node_executions": 50,
            "max_parallel_nodes": 4,
            "max_fan_out_items": 10,
            "max_task_seconds": 60,
            "max_provider_calls": 20,
            "max_artifact_bytes": 1048576,
            "default_retry": {
                "max_attempts": 1,
                "initial_backoff_ms": 100,
                "max_backoff_ms": 1000,
                "multiplier": 2.0,
            },
        },
    }

    outcome = await run_workflow(
        doc,
        {"goal": "Find my invoices and receipts"},
        registry=registry,
        contracts_root=repo_contracts_root,
        agent_runtime=AgentRuntime(chat_provider=scripted_chat),
    )

    assert fake_gmail.queries == ["invoice", "receipt"]
    assert isinstance(outcome, WorkflowRunCompleted)
    assert isinstance(outcome.output, dict)
    assert outcome.output["text"] == "Final summary: Found invoice and receipt emails."
    assert outcome.output["provider_calls"] == 5


@pytest.mark.asyncio
async def test_agent_batch_delegation_and_handoff_preserve_calls(repo_contracts_root) -> None:
    input_id = str(uuid4())
    orch_id = str(uuid4())
    agent_b_id = str(uuid4())
    agent_c_id = str(uuid4())
    gmail_id = str(uuid4())
    output_id = str(uuid4())

    fake_gmail = _FakeGmailExecutor()
    registry = build_runner_registry(repo_contracts_root)
    registry._node_factories["action.http-request@1"] = lambda: fake_gmail
    registry.build(strict_catalog=True)

    b_tool = f"delegate_to_agent_{agent_b_id.replace('-', '')[:12]}"
    c_handoff = f"handoff_to_agent_{agent_c_id.replace('-', '')[:12]}"

    scripted_chat = _ScriptedChatProvider(
        [
            # 1. Orchestrator emits BOTH a delegate AND a node tool call in one batch
            ChatCompletion(
                text="",
                usage=ChatUsage(10, 5, 15),
                tool_calls=(
                    ToolCall(id="call_del", name=b_tool, arguments={"message": "Check B"}),
                    ToolCall(
                        id="call_after",
                        name="orch_gmail",
                        arguments={"query": {"q": "after_delegate"}},
                    ),
                ),
            ),
            # 2. Agent B hands off to Agent C (must preserve Orchestrator's call_del)
            ChatCompletion(
                text="",
                usage=ChatUsage(10, 5, 15),
                tool_calls=(
                    ToolCall(id="call_ho", name=c_handoff, arguments={"message": "Finish for B"}),
                ),
            ),
            # 3. Agent C finishes -> returns to Orchestrator for call_del, then call_after runs
            ChatCompletion(text="Result from C", usage=ChatUsage(10, 5, 15)),
            # 4. Orchestrator receives both tool results and finishes
            ChatCompletion(text="Combined final", usage=ChatUsage(10, 5, 15)),
        ]
    )

    doc = {
        "schema_version": "1.0",
        "workflow_id": str(uuid4()),
        "name": "Batch and Handoff",
        "input_schema": {"type": "object", "properties": {"goal": {"type": "string"}}},
        "output_schema": {"type": "object", "additionalProperties": True},
        "nodes": [
            {"id": input_id, "type": "data.input@1", "position": {"x": 0, "y": 0}, "config": {}},
            {
                "id": orch_id,
                "type": "ai.agent@1",
                "position": {"x": 100, "y": 0},
                "config": {"model": "gpt-4o-mini", "max_turns": 5},
            },
            {
                "id": agent_b_id,
                "type": "ai.agent@1",
                "position": {"x": 200, "y": 100},
                "config": {"model": "gpt-4o-mini", "max_turns": 5},
            },
            {
                "id": agent_c_id,
                "type": "ai.agent@1",
                "position": {"x": 300, "y": 100},
                "config": {"model": "gpt-4o-mini", "max_turns": 5},
            },
            {
                "id": gmail_id,
                "type": "action.http-request@1",
                "position": {"x": 200, "y": 200},
                "config": {
                    "method": "GET",
                    "url_template": "https://gmail.googleapis.com/gmail/v1/users/me/messages",
                    "timeout_seconds": 30,
                    "max_response_bytes": 1048576,
                    "max_redirects": 2,
                },
            },
            {
                "id": output_id,
                "type": "data.output@1",
                "position": {"x": 400, "y": 0},
                "config": {},
            },
        ],
        "edges": [
            {
                "id": str(uuid4()),
                "edge_type": "data",
                "source_node_id": input_id,
                "source_port": "value",
                "target_node_id": orch_id,
                "target_port": "goal",
            },
            {
                "id": str(uuid4()),
                "edge_type": "agent_relation",
                "source_node_id": orch_id,
                "target_node_id": agent_b_id,
                "relation": {"kind": "order", "max_turns": 5},
            },
            {
                "id": str(uuid4()),
                "edge_type": "agent_relation",
                "source_node_id": agent_b_id,
                "target_node_id": agent_c_id,
                "relation": {"kind": "handoff", "max_turns": 5},
            },
            {
                "id": str(uuid4()),
                "edge_type": "tool",
                "source_node_id": orch_id,
                "target_node_id": gmail_id,
                "tool_spec": {"tool_name": "orch_gmail", "max_calls": 5},
            },
            {
                "id": str(uuid4()),
                "source_node_id": orch_id,
                "source_port": "response",
                "target_node_id": output_id,
                "target_port": "value",
            },
        ],
        "execution_policy": {
            "timeout_seconds": 60,
            "max_node_executions": 50,
            "max_parallel_nodes": 4,
            "max_fan_out_items": 10,
            "max_task_seconds": 60,
            "max_provider_calls": 20,
            "max_artifact_bytes": 1048576,
            "default_retry": {
                "max_attempts": 1,
                "initial_backoff_ms": 100,
                "max_backoff_ms": 1000,
                "multiplier": 2.0,
            },
        },
    }

    outcome = await run_workflow(
        doc,
        {"goal": "Test batch and handoff"},
        registry=registry,
        contracts_root=repo_contracts_root,
        agent_runtime=AgentRuntime(chat_provider=scripted_chat),
    )

    assert isinstance(outcome, WorkflowRunCompleted)
    assert fake_gmail.queries == ["after_delegate"]
    assert isinstance(outcome.output, dict)
    assert outcome.output["text"] == "Combined final"


@pytest.mark.asyncio
async def test_agent_tool_require_approval_interrupts_and_resumes(repo_contracts_root) -> None:
    input_id = str(uuid4())
    agent_id = str(uuid4())
    gmail_id = str(uuid4())
    output_id = str(uuid4())

    fake_gmail = _FakeGmailExecutor()
    registry = build_runner_registry(repo_contracts_root)
    registry._node_factories["action.http-request@1"] = lambda: fake_gmail
    registry.build(strict_catalog=True)

    scripted_chat = _ScriptedChatProvider(
        [
            ChatCompletion(
                text="",
                usage=ChatUsage(10, 5, 15),
                tool_calls=(
                    ToolCall(
                        id="call_send",
                        name="sensitive_action",
                        arguments={"query": {"q": "approved_query"}},
                    ),
                ),
            ),
            ChatCompletion(text="Action completed after approval", usage=ChatUsage(10, 5, 15)),
        ]
    )

    doc = {
        "schema_version": "1.0",
        "workflow_id": str(uuid4()),
        "name": "Approval Gated Tool",
        "input_schema": {"type": "object", "properties": {"goal": {"type": "string"}}},
        "output_schema": {"type": "object", "additionalProperties": True},
        "nodes": [
            {"id": input_id, "type": "data.input@1", "position": {"x": 0, "y": 0}, "config": {}},
            {
                "id": agent_id,
                "type": "ai.agent@1",
                "position": {"x": 100, "y": 0},
                "config": {"model": "gpt-4o-mini", "max_turns": 5},
            },
            {
                "id": gmail_id,
                "type": "action.http-request@1",
                "position": {"x": 200, "y": 100},
                "config": {
                    "method": "GET",
                    "url_template": "https://gmail.googleapis.com/gmail/v1/users/me/messages",
                    "timeout_seconds": 30,
                    "max_response_bytes": 1048576,
                    "max_redirects": 2,
                },
            },
            {
                "id": output_id,
                "type": "data.output@1",
                "position": {"x": 300, "y": 0},
                "config": {},
            },
        ],
        "edges": [
            {
                "id": str(uuid4()),
                "edge_type": "data",
                "source_node_id": input_id,
                "source_port": "value",
                "target_node_id": agent_id,
                "target_port": "goal",
            },
            {
                "id": str(uuid4()),
                "edge_type": "tool",
                "source_node_id": agent_id,
                "target_node_id": gmail_id,
                "tool_spec": {"tool_name": "sensitive_action", "require_approval": True},
            },
            {
                "id": str(uuid4()),
                "source_node_id": agent_id,
                "source_port": "response",
                "target_node_id": output_id,
                "target_port": "value",
            },
        ],
        "execution_policy": {
            "timeout_seconds": 60,
            "max_node_executions": 50,
            "max_parallel_nodes": 4,
            "max_fan_out_items": 10,
            "max_task_seconds": 60,
            "max_provider_calls": 20,
            "max_artifact_bytes": 1048576,
            "default_retry": {
                "max_attempts": 1,
                "initial_backoff_ms": 100,
                "max_backoff_ms": 1000,
                "multiplier": 2.0,
            },
        },
    }

    checkpointer = InMemoryCheckpointer()
    agent_runtime = AgentRuntime(chat_provider=scripted_chat)

    paused = await run_workflow(
        doc,
        {"goal": "Run gated tool"},
        registry=registry,
        checkpointer=checkpointer,
        contracts_root=repo_contracts_root,
        agent_runtime=agent_runtime,
    )
    assert isinstance(paused, WorkflowRunWaiting)
    assert paused.approval_id is not None
    assert paused.approval_request is not None
    assert "request_payload" in paused.approval_request
    assert "allowed_response_schema" in paused.approval_request
    assert fake_gmail.queries == []

    resumed = await resume_workflow(
        run_id=paused.run_id,
        waiting_reason="HUMAN",
        interrupt_id=paused.interrupt_id,
        approval_id=paused.approval_id,
        task_id=None,
        decision={"decision": "approved"},
        definition=doc,
        registry=registry,
        checkpointer=checkpointer,
        contracts_root=repo_contracts_root,
        agent_runtime=agent_runtime,
    )
    assert isinstance(resumed, WorkflowRunCompleted)
    assert fake_gmail.queries == ["approved_query"]
    assert isinstance(resumed.output, dict)
    assert resumed.output["text"] == "Action completed after approval"
