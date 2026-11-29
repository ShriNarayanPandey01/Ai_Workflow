from __future__ import annotations

import argparse
import asyncio
import json
from pathlib import Path
from uuid import UUID

from ai_workflow.config.settings import load_settings
from ai_workflow.contracts.common.types import JsonValue
from ai_workflow.contracts.workflow.definition import load_workflow_definition
from ai_workflow.providers.chat import (
    ChatCompletion,
    ChatProvider,
    ChatRequest,
    ChatUsage,
    ToolCall,
    build_chat_provider,
)
from ai_workflow.runtime.control.agent import AgentRuntime
from ai_workflow.runtime.engine.engine import WorkflowRunCompleted, run_workflow
from ai_workflow.runtime.registry.bootstrap import build_runner_registry


class _ConsoleHooks:
    async def on_node_started(self, *, node_id: UUID, node_type: str) -> None:
        print(f"[node.started]   {node_type} ({node_id})", flush=True)

    async def on_node_completed(
        self,
        *,
        node_id: UUID,
        node_type: str,
        outputs: dict[str, JsonValue],
    ) -> None:
        preview = json.dumps(outputs)[:180]
        print(f"[node.completed] {node_type} ({node_id}) -> {preview}...", flush=True)

    async def on_node_failed(self, *, node_id: UUID, node_type: str, error: str) -> None:
        print(f"[node.failed]    {node_type} ({node_id}) -> {error}", flush=True)


class _DemoResearchChatProvider:
    """Scripted multi-agent LLM driver for --mock mode (tool HTTP calls still run live)."""

    def __init__(self) -> None:
        self._step = 0

    async def complete(self, request: ChatRequest) -> ChatCompletion:
        self._step += 1
        tool_names = [t.name for t in (request.tools or [])]

        if self._step == 1:
            delegate = next(n for n in tool_names if n.startswith("delegate_to_"))
            return ChatCompletion(
                text="",
                usage=ChatUsage(50, 20, 70),
                tool_calls=(
                    ToolCall(
                        id="call_orch_1",
                        name=delegate,
                        arguments={
                            "message": (
                                "Look up Wikipedia summaries for 'Multi-agent_system' "
                                "and 'Model_Context_Protocol' and summarize key facts."
                            )
                        },
                    ),
                ),
            )
        if self._step == 2:
            return ChatCompletion(
                text="",
                usage=ChatUsage(60, 20, 80),
                tool_calls=(
                    ToolCall(
                        id="call_res_1",
                        name="wikipedia_summary",
                        arguments={"url_variables": {"title": "Multi-agent_system"}},
                    ),
                ),
            )
        if self._step == 3:
            return ChatCompletion(
                text="",
                usage=ChatUsage(80, 20, 100),
                tool_calls=(
                    ToolCall(
                        id="call_res_2",
                        name="wikipedia_summary",
                        arguments={"url_variables": {"title": "Model_Context_Protocol"}},
                    ),
                ),
            )
        if self._step == 4:
            return ChatCompletion(
                text=(
                    "Researcher Findings:\n"
                    "- Multi-agent system (MAS): computerized system composed of multiple "
                    "interacting intelligent agents.\n"
                    "- Model Context Protocol (MCP): open standard for connecting AI "
                    "assistants to external tools and data sources."
                ),
                usage=ChatUsage(120, 40, 160),
            )
        if self._step == 5:
            critic = next(n for n in tool_names if n.startswith("request_review_from_"))
            return ChatCompletion(
                text="",
                usage=ChatUsage(90, 20, 110),
                tool_calls=(
                    ToolCall(
                        id="call_orch_2",
                        name=critic,
                        arguments={
                            "message": (
                                "Review the Researcher findings for completeness and clarity."
                            )
                        },
                    ),
                ),
            )
        if self._step == 6:
            return ChatCompletion(
                text=(
                    "Critic Review: Findings are accurate and concise. Recommend highlighting "
                    "how MAS orchestration complements MCP tool integration."
                ),
                usage=ChatUsage(70, 30, 100),
            )
        return ChatCompletion(
            text=(
                "## Final Research Brief\n\n"
                "1. **Multi-Agent Systems (MAS)** coordinate multiple specialized agents to "
                "solve tasks beyond a single monolithic agent.\n"
                "2. **Model Context Protocol (MCP)** standardizes how agents connect to "
                "external tools and data sources.\n"
                "3. **Synthesis**: Combining an Orchestrator + specialized Researcher/Critic "
                "agents with typed tool edges enables repeatable, auditable research."
            ),
            usage=ChatUsage(140, 60, 200),
        )


async def main() -> None:
    parser = argparse.ArgumentParser(description="Run Multi-Agent Research Workflow")
    parser.add_argument(
        "topic",
        nargs="*",
        default=["Multi-agent systems and Model Context Protocol"],
        help="Research topic",
    )
    parser.add_argument("--model", default=None, help="Override LLM model ID")
    parser.add_argument(
        "--mock",
        action="store_true",
        help="Use scripted multi-agent LLM turns while still executing live tool HTTP calls",
    )
    args = parser.parse_args()

    settings = load_settings()
    topic = " ".join(args.topic)
    use_gemini = bool(settings.gemini_api_key)
    model_id = args.model or ("gemini-3.1-flash-lite" if use_gemini else settings.chat_model_id)
    base_url = (
        "https://generativelanguage.googleapis.com/v1beta/openai"
        if use_gemini
        else settings.chat_base_url
    )
    api_key = settings.gemini_api_key if use_gemini else settings.chat_api_key

    fixture_path = (
        settings.contracts_root
        / "fixtures"
        / "valid"
        / "workflow-research-orchestrator.json"
    )
    workflow = load_workflow_definition(fixture_path, contracts_root=settings.contracts_root)

    # Override agent models to match the configured environment model
    for node in workflow.nodes:
        if node.type == "ai.agent@1":
            node.config["model"] = model_id

    registry = build_runner_registry(settings.contracts_root, settings=settings)
    chat_provider: ChatProvider = (
        _DemoResearchChatProvider()
        if args.mock
        else build_chat_provider(
            fake_llm=settings.fake_llm,
            api_key=api_key,
            base_url=base_url,
        )
    )
    agent_runtime = AgentRuntime(
        chat_provider=chat_provider,
        default_base_url=base_url,
    )

    mode = "mock-llm + live-tools" if args.mock else f"live-gemini ({model_id})"
    print(f"Running Multi-Agent Research Workflow [{mode}]")
    print(f"Topic: {topic}\n", flush=True)

    outcome = await run_workflow(
        workflow,
        {"topic": topic},
        registry=registry,
        hooks=_ConsoleHooks(),
        contracts_root=settings.contracts_root,
        agent_runtime=agent_runtime,
    )

    print("\n=== WORKFLOW OUTCOME ===")
    if isinstance(outcome, WorkflowRunCompleted) and isinstance(outcome.output, dict):
        print(f"Provider calls: {outcome.output.get('provider_calls')}")
        print(f"Tool steps:     {outcome.output.get('turns')}\n")
        print(outcome.output.get("text", ""))
    else:
        print(outcome)


if __name__ == "__main__":
    asyncio.run(main())
