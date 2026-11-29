from __future__ import annotations

from ai_workflow.contracts.common.types import JsonValue
from ai_workflow.nodes.base import ExecutionContext, NodeResult


class AgentNodeExecutor:
    """Placeholder executor for ``ai.agent@1`` when invoked outside AgentRuntime."""

    node_type = "ai.agent@1"

    async def execute(
        self,
        context: ExecutionContext,
        config: dict[str, JsonValue],
        inputs: dict[str, JsonValue],
    ) -> NodeResult:
        del context, config, inputs
        msg = "ai.agent@1 must be executed via AgentRuntime in the workflow engine"
        raise RuntimeError(msg)
