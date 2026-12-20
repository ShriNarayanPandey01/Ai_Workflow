from __future__ import annotations

import json
import re
from collections.abc import Awaitable, Callable
from copy import deepcopy
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any
from uuid import UUID, uuid4

from ai_workflow.contracts.common.types import JsonValue
from ai_workflow.contracts.workflow.definition import (
    AgentRelationSpec,
    ToolEdgeSpec,
    WorkflowDefinition,
    WorkflowEdge,
    WorkflowNode,
)
from ai_workflow.nodes.base import ExecutionContext, NodeResult, TransientNodeError
from ai_workflow.providers.chat import (
    ChatMessage,
    ChatProvider,
    ChatRequest,
    OpenAICompatibleChatProvider,
    ToolCall,
    ToolDefinition,
)
from ai_workflow.providers.registry import ProviderFactory
from ai_workflow.runtime.engine.invoke import NodeInvoker, RetryingNodeInvoker
from ai_workflow.runtime.graph.interrupt import WorkflowInterrupt
from ai_workflow.runtime.graph.keys import RuntimeKeys
from ai_workflow.runtime.graph.scheduler import SchedulerSnapshot
from ai_workflow.runtime.graph.state import WorkflowState
from ai_workflow.runtime.persistence.checkpoint import Checkpointer
from ai_workflow.runtime.registry import NodeRegistration, RuntimeRegistry
from ai_workflow.security.redaction import redact_value

if TYPE_CHECKING:
    from ai_workflow.runtime.cancel import CancelRegistry
    from ai_workflow.runtime.engine.engine import WorkflowRunHooks
    from ai_workflow.security.credentials import CredentialResolver

_TOOL_NAME_SANITIZE = re.compile(r"[^a-zA-Z0-9_]+")
_BOARD_POST_TOOL = "post_to_shared_board"
_BOARD_READ_TOOL = "read_shared_board"
_APPROVALS_KEY = "_agent_tool_approvals"


class AgentRuntimeError(RuntimeError):
    """Raised when an agent cluster violates invariants or execution budgets."""


class AgentClusterCancelled(RuntimeError):
    """Raised when cooperative cancellation is observed inside an agent cluster."""

    def __init__(self, reason: str) -> None:
        self.reason = reason
        super().__init__(f"Agent cluster cancelled: {reason}")


class AgentCallFrame:
    """Encapsulated execution frame for one active agent invocation on the call stack."""

    def __init__(
        self,
        *,
        agent_node_id: str,
        remaining_turns: int,
        messages: list[dict[str, JsonValue]] | None = None,
        pending_tool_calls: list[dict[str, JsonValue]] | None = None,
        caller_agent_id: str | None = None,
        caller_tool_call_id: str | None = None,
        relation_kind: str | None = None,
    ) -> None:
        if not agent_node_id:
            msg = "agent_node_id is required"
            raise ValueError(msg)
        if remaining_turns < 0:
            msg = "remaining_turns cannot be negative"
            raise ValueError(msg)

        self._agent_node_id = agent_node_id
        self._caller_agent_id = caller_agent_id
        self._caller_tool_call_id = caller_tool_call_id
        self._relation_kind = relation_kind
        self._remaining_turns = remaining_turns
        self._messages: list[dict[str, JsonValue]] = (
            [deepcopy(m) for m in messages] if messages is not None else []
        )
        self._pending_tool_calls: list[dict[str, JsonValue]] = (
            [deepcopy(tc) for tc in pending_tool_calls]
            if pending_tool_calls is not None
            else []
        )

    @property
    def agent_node_id(self) -> str:
        return self._agent_node_id

    @property
    def caller_agent_id(self) -> str | None:
        return self._caller_agent_id

    @property
    def caller_tool_call_id(self) -> str | None:
        return self._caller_tool_call_id

    @property
    def relation_kind(self) -> str | None:
        return self._relation_kind

    @property
    def remaining_turns(self) -> int:
        return self._remaining_turns

    @property
    def has_pending_tool_calls(self) -> bool:
        return len(self._pending_tool_calls) > 0

    @property
    def messages(self) -> tuple[dict[str, JsonValue], ...]:
        """Return a defensive copy of the conversation history."""
        return tuple(deepcopy(m) for m in self._messages)

    def consume_turn(self) -> None:
        if self._remaining_turns <= 0:
            msg = f"Agent {self._agent_node_id} has no remaining turns"
            raise AgentRuntimeError(msg)
        self._remaining_turns -= 1

    def append_message(self, message: dict[str, JsonValue]) -> None:
        if "role" not in message:
            msg = "Message must include a role"
            raise ValueError(msg)
        self._messages.append(deepcopy(message))

    def enqueue_pending_tool_calls(self, tool_calls: list[dict[str, JsonValue]]) -> None:
        self._pending_tool_calls.extend(deepcopy(tc) for tc in tool_calls)

    def pop_pending_tool_call(self) -> ToolCall:
        if not self._pending_tool_calls:
            msg = "No pending tool calls in frame"
            raise AgentRuntimeError(msg)
        return _dict_to_tool_call(self._pending_tool_calls.pop(0))

    def requeue_front_tool_call(self, tc: ToolCall) -> None:
        self._pending_tool_calls.insert(0, _tool_call_to_dict(tc))

    def to_json(self) -> dict[str, JsonValue]:
        return {
            "agent_node_id": self._agent_node_id,
            "caller_agent_id": self._caller_agent_id,
            "caller_tool_call_id": self._caller_tool_call_id,
            "relation_kind": self._relation_kind,
            "remaining_turns": self._remaining_turns,
            "messages": deepcopy(self._messages),
            "pending_tool_calls": deepcopy(self._pending_tool_calls),
        }

    @classmethod
    def from_json(cls, raw: dict[str, JsonValue]) -> AgentCallFrame:
        messages_raw = raw.get("messages")
        messages = (
            [m for m in messages_raw if isinstance(m, dict)]
            if isinstance(messages_raw, list)
            else []
        )
        pending_raw = raw.get("pending_tool_calls")
        pending = (
            [tc for tc in pending_raw if isinstance(tc, dict)]
            if isinstance(pending_raw, list)
            else []
        )
        return cls(
            agent_node_id=str(raw["agent_node_id"]),
            caller_agent_id=str(raw["caller_agent_id"])
            if raw.get("caller_agent_id") is not None
            else None,
            caller_tool_call_id=str(raw["caller_tool_call_id"])
            if raw.get("caller_tool_call_id") is not None
            else None,
            relation_kind=str(raw["relation_kind"])
            if raw.get("relation_kind") is not None
            else None,
            remaining_turns=int(raw["remaining_turns"])
            if isinstance(raw.get("remaining_turns"), int)
            else 0,
            messages=messages,
            pending_tool_calls=pending,
        )


class AgentClusterFrame:
    """Encapsulated state for a running multi-agent cluster, persisted in checkpoints."""

    def __init__(
        self,
        *,
        entry_node_id: str,
        stack: list[AgentCallFrame] | None = None,
        tool_call_counts: dict[str, int] | None = None,
        shared_board: list[dict[str, JsonValue]] | None = None,
        provider_calls: int = 0,
        step_seq: int = 0,
        completed: bool = False,
        final_output: JsonValue = None,
        pending_approval: dict[str, JsonValue] | None = None,
    ) -> None:
        if not entry_node_id:
            msg = "entry_node_id is required"
            raise ValueError(msg)
        if provider_calls < 0 or step_seq < 0:
            msg = "Counters cannot be negative"
            raise ValueError(msg)

        self._entry_node_id = entry_node_id
        self._stack: list[AgentCallFrame] = list(stack) if stack is not None else []
        self._tool_call_counts: dict[str, int] = (
            dict(tool_call_counts) if tool_call_counts is not None else {}
        )
        self._shared_board: list[dict[str, JsonValue]] = (
            [deepcopy(entry) for entry in shared_board] if shared_board is not None else []
        )
        self._provider_calls = provider_calls
        self._step_seq = step_seq
        self._completed = completed
        self._final_output = deepcopy(final_output)
        self._pending_approval: dict[str, JsonValue] | None = (
            deepcopy(pending_approval) if pending_approval is not None else None
        )

    @property
    def entry_node_id(self) -> str:
        return self._entry_node_id

    @property
    def has_active_frames(self) -> bool:
        return len(self._stack) > 0

    @property
    def stack_depth(self) -> int:
        return len(self._stack)

    @property
    def provider_calls(self) -> int:
        return self._provider_calls

    @property
    def step_seq(self) -> int:
        return self._step_seq

    @property
    def completed(self) -> bool:
        return self._completed

    @property
    def final_output(self) -> JsonValue:
        return deepcopy(self._final_output)

    @property
    def pending_approval(self) -> dict[str, JsonValue] | None:
        return deepcopy(self._pending_approval)

    def set_pending_approval(
        self,
        *,
        interrupt_id: str,
        agent_node_id: str,
        tool_name: str,
        inputs: dict[str, JsonValue],
    ) -> None:
        self._pending_approval = {
            "interrupt_id": interrupt_id,
            "agent_node_id": agent_node_id,
            "tool_name": tool_name,
            "inputs": deepcopy(inputs),
        }

    def clear_pending_approval(self) -> None:
        self._pending_approval = None

    @property
    def shared_board(self) -> tuple[dict[str, JsonValue], ...]:
        """Return a defensive copy of shared blackboard messages."""
        return tuple(deepcopy(item) for item in self._shared_board)

    def current_frame(self) -> AgentCallFrame:
        if not self._stack:
            msg = "Agent cluster stack is empty"
            raise AgentRuntimeError(msg)
        return self._stack[-1]

    def push_frame(self, frame: AgentCallFrame) -> None:
        self._stack.append(frame)

    def pop_frame(self) -> AgentCallFrame:
        if not self._stack:
            msg = "Cannot pop from empty agent cluster stack"
            raise AgentRuntimeError(msg)
        return self._stack.pop()

    def increment_provider_calls(self, *, max_calls: int) -> None:
        if self._provider_calls >= max_calls:
            msg = f"Exceeded max_provider_calls ({max_calls})"
            raise AgentRuntimeError(msg)
        self._provider_calls += 1

    def next_step_seq(self) -> int:
        self._step_seq += 1
        return self._step_seq

    def tool_call_count(self, edge_id: str) -> int:
        return self._tool_call_counts.get(edge_id, 0)

    def record_tool_call(self, edge_id: str, *, max_calls: int | None = None) -> int:
        used = self._tool_call_counts.get(edge_id, 0)
        if max_calls is not None and used >= max_calls:
            msg = f"Tool edge {edge_id} reached max_calls ({max_calls})"
            raise AgentRuntimeError(msg)
        self._tool_call_counts[edge_id] = used + 1
        return used + 1

    def post_to_board(self, *, author_id: str, message: str) -> None:
        self._shared_board.append(
            {
                "author_id": author_id,
                "message": message,
                "seq": len(self._shared_board) + 1,
            }
        )

    def mark_completed(self, output: JsonValue) -> None:
        self._completed = True
        self._final_output = deepcopy(output)

    def to_json(self) -> dict[str, JsonValue]:
        return {
            "entry_node_id": self._entry_node_id,
            "stack": [frame.to_json() for frame in self._stack],
            "tool_call_counts": dict(self._tool_call_counts),
            "shared_board": deepcopy(self._shared_board),
            "provider_calls": self._provider_calls,
            "step_seq": self._step_seq,
            "completed": self._completed,
            "final_output": deepcopy(self._final_output),
            "pending_approval": deepcopy(self._pending_approval),
        }

    @classmethod
    def from_json(cls, raw: dict[str, JsonValue]) -> AgentClusterFrame:
        stack_raw = raw.get("stack")
        stack = (
            [AgentCallFrame.from_json(item) for item in stack_raw if isinstance(item, dict)]
            if isinstance(stack_raw, list)
            else []
        )
        counts_raw = raw.get("tool_call_counts")
        counts = (
            {str(k): int(v) for k, v in counts_raw.items() if isinstance(v, int)}
            if isinstance(counts_raw, dict)
            else {}
        )
        board_raw = raw.get("shared_board")
        board = (
            [item for item in board_raw if isinstance(item, dict)]
            if isinstance(board_raw, list)
            else []
        )
        pending_approval_raw = raw.get("pending_approval")
        return cls(
            entry_node_id=str(raw["entry_node_id"]),
            stack=stack,
            tool_call_counts=counts,
            shared_board=board,
            provider_calls=int(raw["provider_calls"])
            if isinstance(raw.get("provider_calls"), int)
            else 0,
            step_seq=int(raw["step_seq"]) if isinstance(raw.get("step_seq"), int) else 0,
            completed=bool(raw.get("completed", False)),
            final_output=raw.get("final_output"),
            pending_approval=dict(pending_approval_raw)
            if isinstance(pending_approval_raw, dict)
            else None,
        )


class ToolBinding:
    """Encapsulated binding between an agent node and a tool-connected WorkflowNode."""

    def __init__(
        self,
        *,
        tool_name: str,
        edge: WorkflowEdge,
        target_node: WorkflowNode,
        registration: NodeRegistration,
        fixed_inputs: dict[str, JsonValue],
        max_calls: int | None,
        require_approval: bool,
        llm_definition: ToolDefinition,
    ) -> None:
        self._tool_name = tool_name
        self._edge = edge
        self._target_node = target_node
        self._registration = registration
        self._fixed_inputs = deepcopy(fixed_inputs)
        self._max_calls = max_calls
        self._require_approval = require_approval
        self._llm_definition = llm_definition

    @property
    def tool_name(self) -> str:
        return self._tool_name

    @property
    def edge(self) -> WorkflowEdge:
        return self._edge

    @property
    def target_node(self) -> WorkflowNode:
        return self._target_node

    @property
    def registration(self) -> NodeRegistration:
        return self._registration

    @property
    def max_calls(self) -> int | None:
        return self._max_calls

    @property
    def require_approval(self) -> bool:
        return self._require_approval

    @property
    def llm_definition(self) -> ToolDefinition:
        return self._llm_definition

    def merge_inputs(self, llm_args: dict[str, JsonValue]) -> dict[str, JsonValue]:
        """Merge LLM-supplied arguments with design-time pinned inputs (pinned wins)."""
        return {**deepcopy(llm_args), **deepcopy(self._fixed_inputs)}


class RelationBinding:
    """Encapsulated binding between two agents connected by an agent_relation edge."""

    def __init__(
        self,
        *,
        tool_name: str,
        edge: WorkflowEdge,
        target_agent: WorkflowNode,
        relation: AgentRelationSpec,
        llm_definition: ToolDefinition,
    ) -> None:
        self._tool_name = tool_name
        self._edge = edge
        self._target_agent = target_agent
        self._relation = relation
        self._llm_definition = llm_definition

    @property
    def tool_name(self) -> str:
        return self._tool_name

    @property
    def edge(self) -> WorkflowEdge:
        return self._edge

    @property
    def target_agent(self) -> WorkflowNode:
        return self._target_agent

    @property
    def relation(self) -> AgentRelationSpec:
        return self._relation

    @property
    def llm_definition(self) -> ToolDefinition:
        return self._llm_definition


class AgentToolbox:
    """Encapsulated collection of node tools and inter-agent relation tools for an agent."""

    def __init__(
        self,
        *,
        node_tools: dict[str, ToolBinding],
        relation_tools: dict[str, RelationBinding],
        board_tools: list[ToolDefinition] | None = None,
    ) -> None:
        self._node_tools = dict(node_tools)
        self._relation_tools = dict(relation_tools)
        self._board_tools = list(board_tools) if board_tools is not None else []

    @classmethod
    def compile(
        cls,
        *,
        agent_node: WorkflowNode,
        workflow: WorkflowDefinition,
        registry: RuntimeRegistry,
        nodes_by_id: dict[str, WorkflowNode],
    ) -> AgentToolbox:
        node_tools: dict[str, ToolBinding] = {}
        relation_tools: dict[str, RelationBinding] = {}
        used_names: set[str] = set()
        has_coordinate = False

        for edge in workflow.tool_edges_for(agent_node.id):
            target = nodes_by_id[str(edge.target_node_id)]
            reg = registry.get_node(target.type)
            spec = edge.tool_spec or ToolEdgeSpec()
            if spec.tool_name:
                tool_name = spec.tool_name
                if tool_name in used_names:
                    msg = f"Duplicate explicit tool_name {tool_name!r} on agent {agent_node.id}"
                    raise AgentRuntimeError(msg)
            else:
                tool_name = _unique_tool_name(
                    _default_tool_name(target.type, target.id),
                    used_names,
                )
            used_names.add(tool_name)
            description = spec.description_override or reg.manifest.description

            properties: dict[str, Any] = {}
            required: list[str] = []
            for port in reg.manifest.inputs:
                if port.name in spec.fixed_inputs:
                    continue
                prop_schema = dict(port.schema_)
                if port.description:
                    prop_schema["description"] = port.description
                properties[port.name] = prop_schema
                if port.required:
                    required.append(port.name)

            llm_def = ToolDefinition(
                name=tool_name,
                description=description,
                parameters={
                    "type": "object",
                    "additionalProperties": False,
                    "properties": properties,
                    "required": required,
                },
            )
            node_tools[tool_name] = ToolBinding(
                tool_name=tool_name,
                edge=edge,
                target_node=target,
                registration=reg,
                fixed_inputs=dict(spec.fixed_inputs),
                max_calls=spec.max_calls,
                require_approval=spec.require_approval,
                llm_definition=llm_def,
            )

        agent_key = str(agent_node.id)
        for edge in workflow.agent_relation_edges():
            assert edge.relation is not None
            is_source = str(edge.source_node_id) == agent_key
            is_reverse_bidir = edge.relation.bidirectional and str(edge.target_node_id) == agent_key
            if not is_source and not is_reverse_bidir:
                continue

            if edge.relation.kind == "coordinate":
                has_coordinate = True

            peer_id = str(edge.target_node_id if is_source else edge.source_node_id)
            peer = nodes_by_id[peer_id]
            raw_name, llm_def = _build_relation_tool_def(peer, edge.relation, edge.label)
            tool_name = _unique_tool_name(raw_name, used_names)
            used_names.add(tool_name)
            if tool_name != raw_name:
                llm_def = ToolDefinition(
                    name=tool_name,
                    description=llm_def.description,
                    parameters=llm_def.parameters,
                )
            relation_tools[tool_name] = RelationBinding(
                tool_name=tool_name,
                edge=edge,
                target_agent=peer,
                relation=edge.relation,
                llm_definition=llm_def,
            )

        board_tools = _board_tool_definitions() if has_coordinate else []
        return cls(
            node_tools=node_tools,
            relation_tools=relation_tools,
            board_tools=board_tools,
        )

    def llm_definitions(self) -> list[ToolDefinition]:
        defs = [b.llm_definition for b in self._node_tools.values()]
        defs.extend(r.llm_definition for r in self._relation_tools.values())
        defs.extend(self._board_tools)
        return defs

    def get_node_tool(self, name: str) -> ToolBinding | None:
        return self._node_tools.get(name)

    def get_relation_tool(self, name: str) -> RelationBinding | None:
        return self._relation_tools.get(name)

    def is_board_tool(self, name: str) -> bool:
        return name in {_BOARD_POST_TOOL, _BOARD_READ_TOOL}


class AgentRuntime:
    """Executes an agentic cluster (tool edges + agent_relation edges) with checkpointing."""

    def __init__(
        self,
        *,
        chat_provider: ChatProvider,
        node_invoker: NodeInvoker | None = None,
        default_base_url: str = "https://api.meta.ai/v1",
        provider_factory: ProviderFactory | None = None,
        default_provider_id: str | None = None,
    ) -> None:
        self._chat_provider = chat_provider
        self._invoker = node_invoker or RetryingNodeInvoker()
        self._default_base_url = default_base_url.rstrip("/")
        self._provider_factory = provider_factory
        self._default_provider_id = default_provider_id

    async def run_cluster(
        self,
        *,
        entry_node: WorkflowNode,
        entry_inputs: dict[str, JsonValue],
        workflow: WorkflowDefinition,
        registry: RuntimeRegistry,
        state: WorkflowState,
        scheduler: SchedulerSnapshot,
        checkpointer: Checkpointer,
        run_id: UUID,
        workspace_id: UUID,
        project_id: UUID,
        credential_resolver: CredentialResolver | None,
        cancel_registry: CancelRegistry | None,
        hooks: WorkflowRunHooks | None,
        max_payload_bytes: int,
        max_node_executions: int,
        deadline: datetime | None,
        checkpoint_state: Callable[..., Awaitable[None]],
    ) -> NodeResult:
        nodes_by_id = workflow.node_by_id()
        frame = _load_or_init_cluster_frame(state, entry_node, entry_inputs)
        max_provider_calls = workflow.execution_policy.max_provider_calls
        owned_providers: dict[tuple[str, str], OpenAICompatibleChatProvider] = {}

        try:
            while frame.has_active_frames:
                if deadline is not None and datetime.now(UTC) >= deadline:
                    msg = "Agent cluster exceeded run timeout"
                    raise AgentRuntimeError(msg)
                if cancel_registry is not None:
                    cancel_req = await cancel_registry.is_cancelled(run_id)
                    if cancel_req is not None:
                        _save_cluster_frame(state, frame)
                        await checkpoint_state(
                            checkpointer=checkpointer,
                            run_id=run_id,
                            state=state,
                            scheduler=scheduler,
                            max_payload_bytes=max_payload_bytes,
                        )
                        raise AgentClusterCancelled(cancel_req.reason)

                current = frame.current_frame()
                agent_node = nodes_by_id[current.agent_node_id]

                toolbox = AgentToolbox.compile(
                    agent_node=agent_node,
                    workflow=workflow,
                    registry=registry,
                    nodes_by_id=nodes_by_id,
                )

                # Drain any queued tool calls from an earlier turn (e.g. after delegation)
                if current.has_pending_tool_calls:
                    switched = await self._process_pending_tool_calls(
                        current=current,
                        agent_node=agent_node,
                        toolbox=toolbox,
                        frame=frame,
                        workflow=workflow,
                        state=state,
                        scheduler=scheduler,
                        checkpointer=checkpointer,
                        run_id=run_id,
                        workspace_id=workspace_id,
                        project_id=project_id,
                        credential_resolver=credential_resolver,
                        cancel_registry=cancel_registry,
                        hooks=hooks,
                        max_payload_bytes=max_payload_bytes,
                        max_node_executions=max_node_executions,
                        deadline=deadline,
                        checkpoint_state=checkpoint_state,
                    )
                    _save_cluster_frame(state, frame)
                    await checkpoint_state(
                        checkpointer=checkpointer,
                        run_id=run_id,
                        state=state,
                        scheduler=scheduler,
                        max_payload_bytes=max_payload_bytes,
                    )
                    if switched:
                        continue

                frame.increment_provider_calls(max_calls=max_provider_calls)
                current.consume_turn()

                provider = await self._resolve_provider(
                    agent_node=agent_node,
                    run_id=run_id,
                    workflow_version_id=workflow.workflow_version_id,
                    credential_resolver=credential_resolver,
                    owned_providers=owned_providers,
                )

                tools = toolbox.llm_definitions()
                raw_provider_id = agent_node.config.get("provider")
                effective_provider_id = (
                    raw_provider_id.strip()
                    if isinstance(raw_provider_id, str) and raw_provider_id.strip()
                    else self._default_provider_id
                )
                effective_model = (
                    self._provider_factory.registry.normalize_model(
                        effective_provider_id,
                        str(agent_node.config["model"]),
                    )
                    if self._provider_factory is not None and effective_provider_id
                    else str(agent_node.config["model"])
                )
                completion = await provider.complete(
                    ChatRequest(
                        model=effective_model,
                        messages=[_dict_to_chat_message(m) for m in current.messages],
                        temperature=_optional_float(agent_node.config.get("temperature")),
                        max_output_tokens=_optional_int(
                            agent_node.config.get("max_output_tokens")
                        ),
                        tools=tools or None,
                    )
                )

                current.append_message(
                    {
                        "role": "assistant",
                        "content": completion.text,
                        "tool_calls": [_tool_call_to_dict(tc) for tc in completion.tool_calls],
                    }
                )

                if not completion.tool_calls:
                    finished = frame.pop_frame()
                    if not frame.has_active_frames:
                        output_payload: JsonValue = {
                            "text": completion.text,
                            "turns": frame.step_seq,
                            "provider_calls": frame.provider_calls,
                        }
                        frame.mark_completed(output_payload)
                        _save_cluster_frame(state, frame)
                        await checkpoint_state(
                            checkpointer=checkpointer,
                            run_id=run_id,
                            state=state,
                            scheduler=scheduler,
                            max_payload_bytes=max_payload_bytes,
                        )
                        return NodeResult(outputs={"response": output_payload})

                    caller = frame.current_frame()
                    caller.append_message(
                        {
                            "role": "tool",
                            "tool_call_id": finished.caller_tool_call_id or "",
                            "content": json.dumps({"result": completion.text}),
                        }
                    )
                    _save_cluster_frame(state, frame)
                    await checkpoint_state(
                        checkpointer=checkpointer,
                        run_id=run_id,
                        state=state,
                        scheduler=scheduler,
                        max_payload_bytes=max_payload_bytes,
                    )
                    continue

                current.enqueue_pending_tool_calls(
                    [_tool_call_to_dict(tc) for tc in completion.tool_calls]
                )
                await self._process_pending_tool_calls(
                    current=current,
                    agent_node=agent_node,
                    toolbox=toolbox,
                    frame=frame,
                    workflow=workflow,
                    state=state,
                    scheduler=scheduler,
                    checkpointer=checkpointer,
                    run_id=run_id,
                    workspace_id=workspace_id,
                    project_id=project_id,
                    credential_resolver=credential_resolver,
                    cancel_registry=cancel_registry,
                    hooks=hooks,
                    max_payload_bytes=max_payload_bytes,
                    max_node_executions=max_node_executions,
                    deadline=deadline,
                    checkpoint_state=checkpoint_state,
                )
                _save_cluster_frame(state, frame)
                await checkpoint_state(
                    checkpointer=checkpointer,
                    run_id=run_id,
                    state=state,
                    scheduler=scheduler,
                    max_payload_bytes=max_payload_bytes,
                )

            msg = "Agent cluster terminated without producing a final response"
            raise AgentRuntimeError(msg)
        finally:
            for owned in owned_providers.values():
                await owned.aclose()

    async def _process_pending_tool_calls(
        self,
        *,
        current: AgentCallFrame,
        agent_node: WorkflowNode,
        toolbox: AgentToolbox,
        frame: AgentClusterFrame,
        workflow: WorkflowDefinition,
        state: WorkflowState,
        scheduler: SchedulerSnapshot,
        checkpointer: Checkpointer,
        run_id: UUID,
        workspace_id: UUID,
        project_id: UUID,
        credential_resolver: CredentialResolver | None,
        cancel_registry: CancelRegistry | None,
        hooks: WorkflowRunHooks | None,
        max_payload_bytes: int,
        max_node_executions: int,
        deadline: datetime | None,
        checkpoint_state: Callable[..., Awaitable[None]],
    ) -> bool:
        """Process queued tool calls on ``current`` until drained or delegated.

        Returns True if control switched to another agent frame.
        """
        while current.has_pending_tool_calls:
            tc = current.pop_pending_tool_call()
            step_id = frame.next_step_seq()

            node_tool = toolbox.get_node_tool(tc.name)
            if node_tool is not None:
                if node_tool.require_approval:
                    merged_for_approval = node_tool.merge_inputs(tc.arguments)
                    pending = frame.pending_approval
                    approvals = state.runtime.get(_APPROVALS_KEY)
                    decision = None
                    if (
                        isinstance(pending, dict)
                        and pending.get("agent_node_id") == str(agent_node.id)
                        and pending.get("tool_name") == node_tool.tool_name
                        and pending.get("inputs") == merged_for_approval
                        and isinstance(approvals, dict)
                    ):
                        interrupt_key = str(pending.get("interrupt_id", ""))
                        if interrupt_key in approvals:
                            decision = approvals.pop(interrupt_key)
                            frame.clear_pending_approval()
                    if decision is None:
                        # Put the tool call back at the front so resume re-executes it
                        interrupt_id = uuid4()
                        approval_id = uuid4()
                        current.requeue_front_tool_call(tc)
                        frame.set_pending_approval(
                            interrupt_id=str(interrupt_id),
                            agent_node_id=str(agent_node.id),
                            tool_name=node_tool.tool_name,
                            inputs=merged_for_approval,
                        )
                        _save_cluster_frame(state, frame)
                        await checkpoint_state(
                            checkpointer=checkpointer,
                            run_id=run_id,
                            state=state,
                            scheduler=scheduler,
                            max_payload_bytes=max_payload_bytes,
                        )
                        raise WorkflowInterrupt(
                            interrupt_id=interrupt_id,
                            waiting_reason="HUMAN",
                            node_id=UUID(frame.entry_node_id),
                            approval_id=approval_id,
                            node_type="ai.agent@1",
                            approval_request={
                                "request_payload": {
                                    "tool_name": node_tool.tool_name,
                                    "node_type": node_tool.target_node.type,
                                    "inputs": merged_for_approval,
                                },
                                "allowed_response_schema": {
                                    "type": "object",
                                    "required": ["decision"],
                                    "properties": {
                                        "decision": {
                                            "type": "string",
                                            "enum": ["approved", "rejected"],
                                        }
                                    },
                                },
                            },
                        )
                    if decision != "approved":
                        current.append_message(
                            {
                                "role": "tool",
                                "tool_call_id": tc.id,
                                "content": json.dumps(
                                    {"error": f"Tool {node_tool.tool_name} rejected by approver"}
                                ),
                            }
                        )
                        continue

                result_payload = await self._invoke_node_tool(
                    binding=node_tool,
                    args=tc.arguments,
                    frame=frame,
                    step_id=step_id,
                    workflow=workflow,
                    scheduler=scheduler,
                    max_node_executions=max_node_executions,
                    run_id=run_id,
                    workspace_id=workspace_id,
                    project_id=project_id,
                    credential_resolver=credential_resolver,
                    cancel_registry=cancel_registry,
                    hooks=hooks,
                    deadline=deadline,
                )
                current.append_message(
                    {
                        "role": "tool",
                        "tool_call_id": tc.id,
                        "content": json.dumps(result_payload),
                    }
                )
                continue

            if toolbox.is_board_tool(tc.name):
                board_result = _handle_board_tool(
                    tc.name,
                    tc.arguments,
                    author_id=str(agent_node.id),
                    frame=frame,
                )
                current.append_message(
                    {
                        "role": "tool",
                        "tool_call_id": tc.id,
                        "content": json.dumps(board_result),
                    }
                )
                continue

            rel_tool = toolbox.get_relation_tool(tc.name)
            if rel_tool is not None:
                if rel_tool.relation.kind == "handoff":
                    prev = frame.pop_frame()
                    frame.push_frame(
                        _build_agent_call_frame(
                            agent_node=rel_tool.target_agent,
                            user_prompt=json.dumps(tc.arguments),
                            max_turns=rel_tool.relation.max_turns,
                            caller_agent_id=prev.caller_agent_id,
                            caller_tool_call_id=prev.caller_tool_call_id,
                            relation_kind="handoff",
                        )
                    )
                    return True

                prompt = _format_relation_prompt(
                    tc.arguments,
                    rel_tool,
                    shared_board=frame.shared_board
                    if rel_tool.relation.kind == "coordinate"
                    else None,
                )
                frame.push_frame(
                    _build_agent_call_frame(
                        agent_node=rel_tool.target_agent,
                        user_prompt=prompt,
                        max_turns=rel_tool.relation.max_turns,
                        caller_agent_id=str(agent_node.id),
                        caller_tool_call_id=tc.id,
                        relation_kind=rel_tool.relation.kind,
                    )
                )
                return True

            current.append_message(
                {
                    "role": "tool",
                    "tool_call_id": tc.id,
                    "content": json.dumps({"error": f"Unknown tool: {tc.name}"}),
                }
            )
        return False

    async def _resolve_provider(
        self,
        *,
        agent_node: WorkflowNode,
        run_id: UUID,
        workflow_version_id: UUID | None,
        credential_resolver: CredentialResolver | None,
        owned_providers: dict[tuple[str, str], OpenAICompatibleChatProvider],
    ) -> ChatProvider:
        raw_provider_id = agent_node.config.get("provider")
        provider_id = (
            raw_provider_id.strip()
            if isinstance(raw_provider_id, str) and raw_provider_id.strip()
            else self._default_provider_id
        )
        raw_base_url = agent_node.config.get("base_url")
        override_base_url = (
            raw_base_url.strip()
            if isinstance(raw_base_url, str) and raw_base_url.strip()
            else None
        )
        if credential_resolver is not None and agent_node.credential_refs:
            slots = list(agent_node.credential_refs.keys()) or ["provider"]
            resolved = await credential_resolver.resolve(
                run_id=run_id,
                node_id=agent_node.id,
                workflow_version_id=workflow_version_id,
                slots=slots,
            )
            api_key = resolved.get("provider")
            if api_key:
                if self._provider_factory is not None:
                    return self._provider_factory.get_chat_provider(
                        provider_id=provider_id,
                        api_key=api_key,
                        base_url=override_base_url,
                    )
                base_url = override_base_url or self._default_base_url
                cache_key = (api_key, base_url)
                if cache_key not in owned_providers:
                    owned_providers[cache_key] = OpenAICompatibleChatProvider(
                        api_key=api_key,
                        base_url=base_url,
                    )
                return owned_providers[cache_key]
        if self._provider_factory is not None and (provider_id or override_base_url):
            return self._provider_factory.get_chat_provider(
                provider_id=provider_id,
                base_url=override_base_url,
            )
        return self._chat_provider

    async def _invoke_node_tool(
        self,
        *,
        binding: ToolBinding,
        args: dict[str, Any],
        frame: AgentClusterFrame,
        step_id: int,
        workflow: WorkflowDefinition,
        scheduler: SchedulerSnapshot,
        max_node_executions: int,
        run_id: UUID,
        workspace_id: UUID,
        project_id: UUID,
        credential_resolver: CredentialResolver | None,
        cancel_registry: CancelRegistry | None,
        hooks: WorkflowRunHooks | None,
        deadline: datetime | None,
    ) -> JsonValue:
        if scheduler.node_executions >= max_node_executions:
            msg = f"Exceeded max_node_executions ({max_node_executions})"
            raise AgentRuntimeError(msg)

        edge_key = str(binding.edge.id)
        try:
            frame.record_tool_call(edge_key, max_calls=binding.max_calls)
        except AgentRuntimeError as exc:
            return {"error": str(exc)}

        scheduler.node_executions += 1
        merged_inputs = binding.merge_inputs(args)
        node = binding.target_node

        def context_factory(attempt: int) -> ExecutionContext:
            return ExecutionContext(
                run_id=run_id,
                workspace_id=workspace_id,
                project_id=project_id,
                workflow_version_id=workflow.workflow_version_id,
                node_id=node.id,
                attempt=attempt,
                deadline=deadline,
                idempotency_key=f"{run_id}:{node.id}:step-{step_id}",
                input_schema=workflow.input_schema,
                output_schema=workflow.output_schema,
                credential_refs=dict(node.credential_refs),
                resource_refs=dict(node.resource_refs),
                credential_resolver=credential_resolver,
                cancel_check=(
                    cancel_registry.cancel_check(run_id)
                    if cancel_registry is not None
                    else (lambda: False)
                ),
            )

        if hooks is not None:
            await hooks.on_node_started(node_id=node.id, node_type=node.type)

        try:
            result, _ = await self._invoker.invoke(
                registration=binding.registration,
                context_factory=context_factory,
                config=node.config,
                inputs=merged_inputs,
                retry=workflow.execution_policy.default_retry,
            )
        except TransientNodeError as exc:
            return {"error": f"Tool {binding.tool_name} transient failure: {exc}"}
        except Exception as exc:
            if hooks is not None:
                await hooks.on_node_failed(node_id=node.id, node_type=node.type, error=str(exc))
            return {"error": f"Tool {binding.tool_name} failed: {exc}"}

        if hooks is not None:
            await hooks.on_node_completed(
                node_id=node.id,
                node_type=node.type,
                outputs=result.outputs,
            )
        return redact_value(result.outputs)


def _default_tool_name(node_type: str, node_id: UUID) -> str:
    base = _TOOL_NAME_SANITIZE.sub("_", node_type.split("@", 1)[0]).strip("_")
    suffix = node_id.hex[:12]
    return f"{base}_{suffix}"


def _unique_tool_name(candidate: str, used: set[str]) -> str:
    if candidate not in used:
        return candidate
    idx = 2
    while f"{candidate}_{idx}" in used:
        idx += 1
    return f"{candidate}_{idx}"


def _build_relation_tool_def(
    target: WorkflowNode,
    relation: AgentRelationSpec,
    label: str | None,
) -> tuple[str, ToolDefinition]:
    short_id = target.id.hex[:12]
    prefix = {
        "order": "delegate_to",
        "ask": "ask",
        "handoff": "handoff_to",
        "critique": "request_review_from",
        "coordinate": "coordinate_with",
    }.get(relation.kind, "message")
    name = f"{prefix}_agent_{short_id}"
    desc = label or relation.instructions or f"{relation.kind.title()} connected agent {target.id}"
    return (
        name,
        ToolDefinition(
            name=name,
            description=desc,
            parameters={
                "type": "object",
                "additionalProperties": False,
                "required": ["message"],
                "properties": {
                    "message": {"type": "string", "description": "Task or question for the agent"},
                    "context": {"type": "object", "description": "Optional structured context"},
                },
            },
        ),
    )


def _board_tool_definitions() -> list[ToolDefinition]:
    return [
        ToolDefinition(
            name=_BOARD_POST_TOOL,
            description="Post a finding or coordination update to the shared multi-agent board.",
            parameters={
                "type": "object",
                "additionalProperties": False,
                "required": ["message"],
                "properties": {"message": {"type": "string"}},
            },
        ),
        ToolDefinition(
            name=_BOARD_READ_TOOL,
            description="Read all messages posted on the shared multi-agent board.",
            parameters={"type": "object", "additionalProperties": False, "properties": {}},
        ),
    ]


def _handle_board_tool(
    name: str,
    args: dict[str, Any],
    *,
    author_id: str,
    frame: AgentClusterFrame,
) -> JsonValue:
    if name == _BOARD_POST_TOOL:
        frame.post_to_board(author_id=author_id, message=str(args.get("message", "")))
        return {"status": "posted", "board_size": len(frame.shared_board)}
    return {"messages": list(frame.shared_board)}


def _build_agent_call_frame(
    *,
    agent_node: WorkflowNode,
    user_prompt: str,
    max_turns: int,
    caller_agent_id: str | None = None,
    caller_tool_call_id: str | None = None,
    relation_kind: str | None = None,
) -> AgentCallFrame:
    messages: list[dict[str, JsonValue]] = []
    system_prompt = agent_node.config.get("system_prompt")
    if isinstance(system_prompt, str) and system_prompt:
        messages.append({"role": "system", "content": system_prompt})
    messages.append({"role": "user", "content": user_prompt})
    return AgentCallFrame(
        agent_node_id=str(agent_node.id),
        remaining_turns=max_turns,
        messages=messages,
        caller_agent_id=caller_agent_id,
        caller_tool_call_id=caller_tool_call_id,
        relation_kind=relation_kind,
    )


def _format_relation_prompt(
    args: dict[str, Any],
    binding: RelationBinding,
    *,
    shared_board: tuple[dict[str, JsonValue], ...] | None = None,
) -> str:
    msg = str(args.get("message", ""))
    ctx = args.get("context")
    parts = []
    if binding.relation.instructions:
        parts.append(f"Instructions: {binding.relation.instructions}")
    if shared_board:
        parts.append(f"Shared Board: {json.dumps(list(shared_board))}")
    parts.append(msg)
    if ctx is not None:
        parts.append(f"Context: {json.dumps(ctx)}")
    return "\n\n".join(parts)


def _load_or_init_cluster_frame(
    state: WorkflowState,
    entry_node: WorkflowNode,
    entry_inputs: dict[str, JsonValue],
) -> AgentClusterFrame:
    raw_frames = state.runtime.get(RuntimeKeys.AGENT_FRAMES)
    entry_id = str(entry_node.id)
    if isinstance(raw_frames, dict) and isinstance(raw_frames.get(entry_id), dict):
        loaded = AgentClusterFrame.from_json(raw_frames[entry_id])
        if not loaded.completed and loaded.has_active_frames:
            return loaded

    goal = entry_inputs.get("goal", entry_inputs)
    goal_text = goal if isinstance(goal, str) else json.dumps(goal)
    max_turns_raw = entry_node.config.get("max_turns", 15)
    max_turns = int(max_turns_raw) if isinstance(max_turns_raw, int) else 15

    root_frame = _build_agent_call_frame(
        agent_node=entry_node,
        user_prompt=goal_text,
        max_turns=max_turns,
    )
    return AgentClusterFrame(entry_node_id=entry_id, stack=[root_frame])


def _save_cluster_frame(state: WorkflowState, frame: AgentClusterFrame) -> None:
    frames = state.runtime.setdefault(RuntimeKeys.AGENT_FRAMES, {})
    if not isinstance(frames, dict):
        frames = {}
        state.runtime[RuntimeKeys.AGENT_FRAMES] = frames
    frames[frame.entry_node_id] = frame.to_json()


def _tool_call_to_dict(tc: ToolCall) -> dict[str, JsonValue]:
    payload: dict[str, JsonValue] = {
        "id": tc.id,
        "name": tc.name,
        "arguments": deepcopy(tc.arguments),
    }
    if tc.extra_content is not None:
        payload["extra_content"] = deepcopy(tc.extra_content)
    return payload


def _dict_to_tool_call(raw: dict[str, JsonValue]) -> ToolCall:
    raw_args = raw.get("arguments")
    args_dict: dict[str, Any] = dict(raw_args) if isinstance(raw_args, dict) else {}
    raw_extra = raw.get("extra_content")
    return ToolCall(
        id=str(raw.get("id", "")),
        name=str(raw.get("name", "")),
        arguments=args_dict,
        extra_content=dict(raw_extra) if isinstance(raw_extra, dict) else None,
    )


def _dict_to_chat_message(raw: dict[str, JsonValue]) -> ChatMessage:
    raw_tcs = raw.get("tool_calls")
    parsed_tcs: list[ToolCall] = []
    if isinstance(raw_tcs, list):
        for tc in raw_tcs:
            if isinstance(tc, dict):
                parsed_tcs.append(_dict_to_tool_call(tc))
    return ChatMessage(
        role=str(raw.get("role", "user")),
        content=str(raw.get("content", "")),
        tool_call_id=str(raw["tool_call_id"]) if raw.get("tool_call_id") is not None else None,
        tool_calls=tuple(parsed_tcs),
    )


def _optional_float(value: JsonValue | None) -> float | None:
    return float(value) if isinstance(value, (int, float)) else None


def _optional_int(value: JsonValue | None) -> int | None:
    return int(value) if isinstance(value, int) else None
