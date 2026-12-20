from __future__ import annotations

import asyncio
import json
from uuid import UUID

from ai_workflow.config.settings import load_settings
from ai_workflow.contracts.common.types import JsonValue
from ai_workflow.contracts.workflow.definition import load_workflow_definition
from ai_workflow.providers.chat import OpenAICompatibleChatProvider
from ai_workflow.runtime.control.agent import AgentRuntime
from ai_workflow.runtime.engine.engine import (
    WorkflowRunCompleted,
    WorkflowRunWaiting,
    resume_workflow,
    run_workflow,
)
from ai_workflow.runtime.persistence.checkpoint import InMemoryCheckpointer
from ai_workflow.runtime.registry.bootstrap import build_runner_registry

GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai"
GEMINI_MODEL = "gemini-flash-lite-latest"


class _StepLogger:
    def __init__(self, label: str) -> None:
        self._label = label

    async def on_node_started(self, *, node_id: UUID, node_type: str) -> None:
        print(f"  [{self._label}] node.started   {node_type} ({str(node_id)[:8]})", flush=True)

    async def on_node_completed(
        self,
        *,
        node_id: UUID,
        node_type: str,
        outputs: dict[str, JsonValue],
    ) -> None:
        preview = json.dumps(outputs)[:120]
        print(
            f"  [{self._label}] node.completed {node_type} ({str(node_id)[:8]}) -> {preview}",
            flush=True,
        )

    async def on_node_failed(self, *, node_id: UUID, node_type: str, error: str) -> None:
        print(f"  [{self._label}] node.failed    {node_type} ({str(node_id)[:8]}) -> {error}", flush=True)


async def run_full_features_high_score(
    *,
    registry,
    agent_runtime: AgentRuntime,
    contracts_root,
) -> None:
    print("\n=== 1. Full-Features Workflow (High-Score Branch: Condition + Prompt + Gemini Chat + Approval + Merge + ForEach/HTTP/Collect + Review) ===")
    fixture = contracts_root / "fixtures" / "valid" / "workflow-e2e-full-features.json"
    workflow = load_workflow_definition(fixture, contracts_root=contracts_root)

    for node in workflow.nodes:
        if node.type == "ai.chat-model@1":
            node.config["model"] = GEMINI_MODEL
        elif node.type == "action.http-request@1":
            node.config["url_template"] = "https://httpbin.org/anything/{{item}}"
            node.config["timeout_seconds"] = 15

    checkpointer = InMemoryCheckpointer()
    hooks = _StepLogger("full-high")

    outcome = await run_workflow(
        workflow,
        {"topic": "Model Context Protocol", "score": 0.9, "items": ["alpha", "beta"]},
        registry=registry,
        checkpointer=checkpointer,
        hooks=hooks,
        contracts_root=contracts_root,
        agent_runtime=agent_runtime,
    )
    assert isinstance(outcome, WorkflowRunWaiting), f"Expected approval pause, got {outcome}"
    print(f"  [full-high] paused at human.approval@1 (interrupt={outcome.interrupt_id})")

    outcome = await resume_workflow(
        run_id=outcome.run_id,
        waiting_reason="HUMAN",
        interrupt_id=outcome.interrupt_id,
        approval_id=outcome.approval_id,
        task_id=None,
        decision={"decision": "approved"},
        definition=workflow,
        registry=registry,
        checkpointer=checkpointer,
        hooks=hooks,
        contracts_root=contracts_root,
        agent_runtime=agent_runtime,
    )
    assert isinstance(outcome, WorkflowRunWaiting), f"Expected review pause, got {outcome}"
    print(f"  [full-high] paused at human.review@1 (interrupt={outcome.interrupt_id})")

    collect_outputs = outcome.state.node_outputs.get("eeeeeeee-eeee-4eee-8eee-eeeeeeeeee08", {})
    collect_result = collect_outputs.get("result", {})
    reviewed = {
        **(collect_result if isinstance(collect_result, dict) else {}),
        "reviewed": True,
        "note": "approved-in-gemini-e2e",
    }

    outcome = await resume_workflow(
        run_id=outcome.run_id,
        waiting_reason="HUMAN",
        interrupt_id=outcome.interrupt_id,
        approval_id=outcome.approval_id,
        task_id=None,
        decision={"value": reviewed},
        definition=workflow,
        registry=registry,
        checkpointer=checkpointer,
        hooks=hooks,
        contracts_root=contracts_root,
        agent_runtime=agent_runtime,
    )
    assert isinstance(outcome, WorkflowRunCompleted), f"Expected completion, got {outcome}"
    print("  [full-high] COMPLETED! Output:", json.dumps(outcome.output)[:220])


async def run_full_features_low_score_loop(
    *,
    registry,
    agent_runtime: AgentRuntime,
    contracts_root,
) -> None:
    print("\n=== 2. Full-Features Workflow (Low-Score Branch: Condition False + Bounded Loop) ===")
    fixture = contracts_root / "fixtures" / "valid" / "workflow-e2e-full-features.json"
    workflow = load_workflow_definition(fixture, contracts_root=contracts_root)
    hooks = _StepLogger("full-loop")

    outcome = await run_workflow(
        workflow,
        {"topic": "Bounded Loop Test", "score": 0.2, "items": ["unused"]},
        registry=registry,
        hooks=hooks,
        contracts_root=contracts_root,
        agent_runtime=agent_runtime,
    )
    assert isinstance(outcome, WorkflowRunCompleted), f"Expected completion, got {outcome}"
    print("  [full-loop] COMPLETED! Output:", json.dumps(outcome.output)[:220])


async def run_multi_agent_research(
    *,
    registry,
    agent_runtime: AgentRuntime,
    contracts_root,
) -> None:
    print("\n=== 3. Multi-Agent Research Workflow (Orchestrator + Order + Critique + Repeated Tool Calls) ===")
    fixture = contracts_root / "fixtures" / "valid" / "workflow-research-orchestrator.json"
    workflow = load_workflow_definition(fixture, contracts_root=contracts_root)

    workflow.execution_policy.timeout_seconds = 600
    for node in workflow.nodes:
        if node.type == "ai.agent@1":
            node.config["model"] = GEMINI_MODEL

    hooks = _StepLogger("agents")
    outcome = await run_workflow(
        workflow,
        {"topic": "Model Context Protocol and Multi-Agent Systems"},
        registry=registry,
        hooks=hooks,
        contracts_root=contracts_root,
        max_run_seconds=600,
        agent_runtime=agent_runtime,
    )
    assert isinstance(outcome, WorkflowRunCompleted), f"Expected completion, got {outcome}"
    assert isinstance(outcome.output, dict)
    print(
        f"  [agents] COMPLETED! provider_calls={outcome.output.get('provider_calls')}, "
        f"turns={outcome.output.get('turns')}"
    )
    print("  [agents] Brief preview:", str(outcome.output.get("text", ""))[:300].replace("\n", " "))


async def main() -> None:
    settings = load_settings()
    if not settings.gemini_api_key:
        raise RuntimeError("GEMINI_API_KEY is required in services/execution-engine/.env")

    gemini_provider = OpenAICompatibleChatProvider(
        api_key=settings.gemini_api_key,
        base_url=GEMINI_BASE_URL,
    )
    try:
        registry = build_runner_registry(
            settings.contracts_root,
            settings=settings,
            chat_provider=gemini_provider,
        )
        agent_runtime = AgentRuntime(
            chat_provider=gemini_provider,
            default_base_url=GEMINI_BASE_URL,
        )

        await run_full_features_high_score(
            registry=registry,
            agent_runtime=agent_runtime,
            contracts_root=settings.contracts_root,
        )
        await run_full_features_low_score_loop(
            registry=registry,
            agent_runtime=agent_runtime,
            contracts_root=settings.contracts_root,
        )
        await run_multi_agent_research(
            registry=registry,
            agent_runtime=agent_runtime,
            contracts_root=settings.contracts_root,
        )
        print("\nALL END-TO-END WORKFLOWS COMPLETED SUCCESSFULLY WITH GEMINI!")
    finally:
        await gemini_provider.aclose()


if __name__ == "__main__":
    asyncio.run(main())
