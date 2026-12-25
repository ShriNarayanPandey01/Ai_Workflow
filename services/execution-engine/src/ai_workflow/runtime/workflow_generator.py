from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any
from uuid import UUID, uuid4

from ai_workflow.contracts.nodes.manifest import NodeManifest
from ai_workflow.providers.chat import ChatMessage, ChatRequest
from ai_workflow.providers.registry import ProviderFactory
from ai_workflow.runtime.registry import RuntimeRegistry

_EXCLUDED_NODE_TYPES = frozenset(
    {
        "market.momentum-screen@1",
        "market.price-history@1",
        "action.cleanup-plan@1",
        "action.cleanup-execute@1",
    }
)

_UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)
_FENCE_RE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.IGNORECASE)

DEFAULT_EXECUTION_POLICY: dict[str, Any] = {
    "timeout_seconds": 300,
    "max_node_executions": 100,
    "max_parallel_nodes": 4,
    "max_fan_out_items": 50,
    "max_task_seconds": 600,
    "max_provider_calls": 50,
    "max_artifact_bytes": 10485760,
    "default_retry": {
        "max_attempts": 2,
        "initial_backoff_ms": 500,
        "max_backoff_ms": 10000,
        "multiplier": 2.0,
        "jitter": True,
    },
}


class WorkflowGenerationError(RuntimeError):
    """Raised when the LLM returns unparseable or structurally unusable output."""


@dataclass(frozen=True, slots=True)
class ChatTurn:
    role: str
    content: str


@dataclass(frozen=True, slots=True)
class WorkflowGenerateRequestData:
    message: str
    workflow_id: UUID
    workflow_name: str
    history: list[ChatTurn]
    provider: str | None = None
    model: str | None = None
    current_definition: dict[str, Any] | None = None
    validation_errors: list[dict[str, Any]] | None = None


@dataclass(frozen=True, slots=True)
class WorkflowGenerateResult:
    reply: str
    summary: str
    stages: list[str]
    definition: dict[str, Any] | None
    provider: str
    model: str
    usage: dict[str, int]


def _is_uuid(value: object) -> bool:
    return isinstance(value, str) and bool(_UUID_RE.match(value.strip()))


def _strip_json_fences(raw: str) -> str:
    text = raw.strip()
    if text.startswith("{"):
        return text
    match = _FENCE_RE.search(text)
    if match:
        return match.group(1).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        return text[start : end + 1]
    return text


def _serialize_catalog(catalog: dict[str, NodeManifest]) -> str:
    items: list[dict[str, Any]] = []
    for node_type in sorted(catalog.keys()):
        if node_type in _EXCLUDED_NODE_TYPES:
            continue
        m = catalog[node_type]
        items.append(
            {
                "type": m.type,
                "display_name": m.display_name,
                "description": m.description,
                "inputs": [
                    {
                        "name": p.name,
                        "required": p.required,
                        "cardinality": p.cardinality,
                        "schema": p.schema_,
                    }
                    for p in m.inputs
                ],
                "outputs": [
                    {
                        "name": p.name,
                        "required": p.required,
                        "cardinality": p.cardinality,
                        "schema": p.schema_,
                    }
                    for p in m.outputs
                ],
                "config_schema": m.config_schema,
            }
        )
    return json.dumps(items, separators=(",", ":"))


def _serialize_providers(provider_factory: ProviderFactory) -> str:
    providers: list[dict[str, Any]] = []
    for spec in provider_factory.registry.list_for_capability("chat"):
        providers.append(
            {
                "provider": spec.id,
                "models": [m.id for m in spec.models_for("chat")],
            }
        )
    for spec in provider_factory.registry.list_for_capability("image"):
        providers.append(
            {
                "provider": spec.id,
                "image_models": [m.id for m in spec.models_for("image")],
            }
        )
    return json.dumps(providers, separators=(",", ":"))


def _build_system_prompt(
    registry: RuntimeRegistry,
    provider_factory: ProviderFactory,
    *,
    default_chat_provider: str,
    default_chat_model: str,
) -> str:
    catalog_json = _serialize_catalog(registry.catalog)
    providers_json = _serialize_providers(provider_factory)
    return f"""You are an AI Workflow Architect chatbot inside AI Workflow Studio.
Your job is to collaborate with the user in plain English to design a valid, runnable WorkflowDefinition JSON graph.

Respond ONLY with a single JSON object matching this exact top-level shape (no prose outside JSON, no markdown fences):
{{
  "reply": "Friendly, concise explanation of the proposed workflow flow (or clarifying question if the request is genuinely ambiguous).",
  "summary": "One-sentence summary of the workflow.",
  "stages": ["Stage 1: ...", "Stage 2: ..."],
  "definition": {{ ...valid WorkflowDefinition JSON... }}
}}

If the user is only asking a question or greeting you without asking to design/modify a workflow, set "definition": null and answer helpfully in "reply".

AVAILABLE NODE MANIFESTS (ONLY use node types from this list):
{catalog_json}

AVAILABLE AI PROVIDERS & MODELS:
{providers_json}
Default chat provider: "{default_chat_provider}", default chat model: "{default_chat_model}".

STRICT WORKFLOW DEFINITION RULES (validated by the backend — every rule is mandatory):
1. Top-level keys ONLY: "schema_version" ("1.0"), "workflow_id" (UUID string), "name" (string), "input_schema" (non-empty JSON Schema object with "type":"object"), "output_schema" (non-empty JSON Schema object with "type":"object"), "nodes" (array), "edges" (array), "execution_policy" (object). Do NOT add unknown top-level keys.
2. Each node keys ONLY: "id" (UUIDv4), "type", "position" ({{"x": number, "y": number}}), "config" (object matching node's config_schema), optional "metadata" ({{"label": "Friendly Name", "note": "Short purpose"}}), optional "credential_refs" ({{}}), optional "resource_refs" ({{}}), optional "input_bindings" (array).
3. Each edge keys ONLY: "id" (UUIDv4), "source_node_id" (UUID), "source_port" (valid output port name), "target_node_id" (UUID), "target_port" (valid input port name), optional "label" (string like "true", "false", "continue", "done", "item").
4. Each input_binding keys ONLY: "target_port", "target_path" ("/" or RFC6901 pointer), "source_node_id", "source_port", "source_path" ("/" or RFC6901 pointer), "origin" ("user").
   - Every binding's source_node_id+source_port+target_port MUST match an existing incoming edge to that node!
   - Use source_path "/" and target_path "/" unless the port's schema explicitly declares that property in "properties". NEVER point source_path "/foo" into a port whose schema only says {{"type":"object"}} without "properties":{{"foo":...}}!
5. Always include at least one "data.input@1" node and at least one "data.output@1" node.
   - Every node must be reachable from "data.input@1" (except disconnected is forbidden).
6. Every required input port on every node must be connected by an incoming edge.
7. Graph cycles are FORBIDDEN except bounded loops through "control.loop@1":
   - "control.loop@1" config MUST include "max_iterations" (integer 1..20), "on_limit" ("done" or "fail"), and "exit_condition" (valid condition AST, e.g. {{"op":"eq","left":{{"kind":"path","value":"/loop/approved"}},"right":{{"kind":"literal","value":true}}}}).
   - Connect "control.loop@1" output "body" into the loop body and connect the end of the loop body back to "control.loop@1" input "iteration" (edge label "continue").
   - Connect "control.loop@1" output "done" onward to the next stage or "data.output@1".
8. "control.for-each@1":
   - config MUST include: "max_items" (int >= 1), "concurrency" (int >= 1), "item_timeout_seconds" (int >= 1), "ordering" ("preserve_input"), "failure_policy" ("continue").
   - NEVER put "human.approval@1", "human.review@1", "control.for-each@1", "control.loop@1", or "ai.agent@1" inside a for-each body.
   - Connect "control.for-each@1" output "done" -> "control.collect@1" input "items".
   - "control.collect@1" config MUST include: "ordering" ("preserve_input") and "artifact_threshold_bytes" (1048576).
9. "control.condition@1":
   - config MUST include "condition" AST using allowed ops ("eq","ne","gt","gte","lt","lte","contains","startsWith","endsWith","exists","isNull","all","any","not").
   - Operand format: {{"kind":"path","value":"/score"}} or {{"kind":"literal","value":0.5}}.
   - Branch outputs are "true" and "false".
10. "ai.prompt-template@1":
    - config MUST include non-empty "template" string (e.g. "Write ideas for {{topic}}") and optional "required_variables" (array of strings matching placeholders).
    - Output port is "text" (object with property "text": string).
11. "ai.chat-model@1":
    - config MUST include "model" (e.g. "{default_chat_model}"), optional "provider" (e.g. "{default_chat_provider}"), "max_output_tokens": 4096 (always >= 4096 so reasoning models never truncate), "timeout_seconds": 120.
    - Input port "prompt" expects object (e.g. from "ai.prompt-template@1" output "text" with source_path "/" and target_path "/").
    - Output port is "response".
12. "human.review@1" / "human.approval@1":
    - "human.review@1" config MUST include "title" and "allowed_response_schema" (e.g. {{"type":"object","required":["approved"],"properties":{{"approved":{{"type":"boolean"}},"feedback":{{"type":"string"}}}}}}). Input port: "value", output port: "value".
    - "human.approval@1" config MUST include "title" and "allowed_response_schema" (e.g. {{"type":"object","required":["decision"],"properties":{{"decision":{{"type":"string"}}}}}}). Input port: "request", output port: "decision".
13. Spatial layout: place nodes cleanly left-to-right starting at x=60, y=160, spacing x by 280 per step and y by 180 for parallel branches.
14. execution_policy MUST be: {json.dumps(DEFAULT_EXECUTION_POLICY, separators=(",", ":"))}
15. When combining outputs from 2+ upstream nodes into one node, insert a "control.merge@1" node upstream (with distinct target_path keys like "/source_a", "/source_b") instead of wiring both directly to the same single input path. For key creative/review AI nodes ("ai.chat-model@1", "ai.agent@1", "ai.image-generate@1"), you may optionally include "pause_after": true inside "metadata" when the user asks to pause/review AI drafts.
"""


def normalize_definition(
    raw_definition: dict[str, Any],
    *,
    workflow_id: UUID,
    workflow_name: str,
) -> dict[str, Any]:
    """Deterministically normalize structural boilerplate without altering graph semantics."""
    defn = dict(raw_definition)
    defn["schema_version"] = "1.0"
    defn["workflow_id"] = str(workflow_id)
    if not isinstance(defn.get("name"), str) or not defn["name"].strip():
        defn["name"] = workflow_name

    if not isinstance(defn.get("input_schema"), dict) or not defn["input_schema"]:
        defn["input_schema"] = {"type": "object", "additionalProperties": True}
    if not isinstance(defn.get("output_schema"), dict) or not defn["output_schema"]:
        defn["output_schema"] = {"type": "object", "additionalProperties": True}

    policy = dict(DEFAULT_EXECUTION_POLICY)
    raw_policy = defn.get("execution_policy")
    if isinstance(raw_policy, dict):
        for key in DEFAULT_EXECUTION_POLICY:
            if key == "default_retry" and isinstance(raw_policy.get("default_retry"), dict):
                retry = dict(DEFAULT_EXECUTION_POLICY["default_retry"])
                for rkey in retry:
                    if raw_policy["default_retry"].get(rkey) is not None:
                        retry[rkey] = raw_policy["default_retry"][rkey]
                policy["default_retry"] = retry
            elif key in raw_policy and raw_policy[key] is not None:
                policy[key] = raw_policy[key]
    defn["execution_policy"] = policy

    # Remap non-UUID node IDs consistently across nodes, edges, and input_bindings.
    id_map: dict[str, str] = {}
    raw_nodes = defn.get("nodes") if isinstance(defn.get("nodes"), list) else []
    normalized_nodes: list[dict[str, Any]] = []
    for idx, item in enumerate(raw_nodes):
        if not isinstance(item, dict):
            continue
        node = dict(item)
        raw_id = str(node.get("id", f"node_{idx}"))
        if _is_uuid(raw_id):
            mapped = raw_id.lower()
        else:
            mapped = str(uuid4())
        id_map[raw_id] = mapped
        node["id"] = mapped

        pos = node.get("position")
        if not isinstance(pos, dict) or not isinstance(pos.get("x"), (int, float)) or not isinstance(pos.get("y"), (int, float)):
            node["position"] = {"x": 60 + (idx % 6) * 280, "y": 140 + (idx // 6) * 180}
        if not isinstance(node.get("config"), dict):
            node["config"] = {}
        normalized_nodes.append(node)

    for node in normalized_nodes:
        raw_bindings = node.get("input_bindings")
        if isinstance(raw_bindings, list):
            fixed_bindings: list[dict[str, Any]] = []
            for b in raw_bindings:
                if not isinstance(b, dict):
                    continue
                nb = dict(b)
                src = str(nb.get("source_node_id", ""))
                if src in id_map:
                    nb["source_node_id"] = id_map[src]
                elif _is_uuid(src):
                    nb["source_node_id"] = src.lower()
                if "origin" not in nb or nb["origin"] not in {"user", "default", "pass_through"}:
                    nb["origin"] = "user"
                fixed_bindings.append(nb)
            node["input_bindings"] = fixed_bindings

    raw_edges = defn.get("edges") if isinstance(defn.get("edges"), list) else []
    normalized_edges: list[dict[str, Any]] = []
    for item in raw_edges:
        if not isinstance(item, dict):
            continue
        edge = dict(item)
        raw_eid = edge.get("id")
        edge["id"] = raw_eid.lower() if _is_uuid(raw_eid) else str(uuid4())
        src = str(edge.get("source_node_id", ""))
        tgt = str(edge.get("target_node_id", ""))
        edge["source_node_id"] = id_map.get(src, src.lower() if _is_uuid(src) else src)
        edge["target_node_id"] = id_map.get(tgt, tgt.lower() if _is_uuid(tgt) else tgt)
        normalized_edges.append(edge)

    defn["nodes"] = normalized_nodes
    defn["edges"] = normalized_edges
    return defn


class WorkflowGenerator:
    """Conversational LLM workflow architect with targeted validation-repair mode."""

    def __init__(
        self,
        *,
        registry: RuntimeRegistry,
        provider_factory: ProviderFactory,
        default_chat_provider: str,
        default_chat_model: str,
    ) -> None:
        self._registry = registry
        self._provider_factory = provider_factory
        self._default_chat_provider = default_chat_provider
        self._default_chat_model = default_chat_model

    async def generate(self, req: WorkflowGenerateRequestData) -> WorkflowGenerateResult:
        provider_id = (
            req.provider.strip()
            if isinstance(req.provider, str) and req.provider.strip()
            else self._default_chat_provider
        )
        raw_model = (
            req.model.strip()
            if isinstance(req.model, str) and req.model.strip()
            else self._resolve_default_model(provider_id)
        )
        effective_model = self._provider_factory.registry.normalize_model(provider_id, raw_model)
        chat_provider = self._provider_factory.get_chat_provider(provider_id=provider_id)

        system_prompt = _build_system_prompt(
            self._registry,
            self._provider_factory,
            default_chat_provider=provider_id,
            default_chat_model=effective_model,
        )

        messages: list[ChatMessage] = [ChatMessage(role="system", content=system_prompt)]

        # Include bounded prior conversation history.
        for turn in req.history[-10:]:
            if turn.role in {"user", "assistant"} and turn.content.strip():
                messages.append(ChatMessage(role=turn.role, content=turn.content.strip()))

        if req.validation_errors and req.current_definition is not None:
            repair_prompt = (
                "Your previous workflow definition FAILED backend validation. Fix ALL listed errors "
                "while preserving the user's intent, node labels, and workflow structure. "
                "Return the full JSON object with the repaired \"definition\", updated \"reply\", \"summary\", and \"stages\".\n\n"
                f"ORIGINAL USER REQUEST:\n{req.message}\n\n"
                f"VALIDATION ERRORS:\n{json.dumps(req.validation_errors, indent=2)}\n\n"
                f"PREVIOUS DEFINITION:\n{json.dumps(req.current_definition, indent=2)}"
            )
            messages.append(ChatMessage(role="user", content=repair_prompt))
        else:
            user_parts = [f"Workflow name: {req.workflow_name}", f"User request: {req.message}"]
            if req.current_definition is not None:
                user_parts.append(
                    "Current previewed/canvas definition to refine (keep IDs where unchanged, "
                    "apply requested edits cleanly):\n"
                    f"{json.dumps(req.current_definition)}"
                )
            messages.append(ChatMessage(role="user", content="\n\n".join(user_parts)))

        completion = await chat_provider.complete(
            ChatRequest(
                model=effective_model,
                messages=messages,
                temperature=0.2,
                max_output_tokens=16384,
                response_format="json_object",
                timeout_seconds=120,
            )
        )

        cleaned = _strip_json_fences(completion.text)
        try:
            parsed = json.loads(cleaned)
        except json.JSONDecodeError as exc:
            msg = f"LLM did not return valid JSON: {exc.msg}"
            raise WorkflowGenerationError(msg) from exc

        if not isinstance(parsed, dict):
            msg = "LLM response must be a JSON object"
            raise WorkflowGenerationError(msg)

        # Support either wrapped { reply, summary, stages, definition } or a bare WorkflowDefinition.
        raw_def: dict[str, Any] | None
        if "definition" in parsed:
            candidate = parsed.get("definition")
            raw_def = candidate if isinstance(candidate, dict) else None
            reply = str(parsed.get("reply") or "Here is the workflow I designed for you.")
            summary = str(parsed.get("summary") or "")
            raw_stages = parsed.get("stages")
            stages = [str(s) for s in raw_stages if isinstance(s, str)] if isinstance(raw_stages, list) else []
        elif "nodes" in parsed and "edges" in parsed:
            raw_def = parsed
            reply = "Here is the generated workflow graph ready for review."
            summary = str(parsed.get("name") or req.workflow_name)
            stages = []
        else:
            raw_def = None
            reply = str(parsed.get("reply") or "Could you clarify the steps you want in this workflow?")
            summary = str(parsed.get("summary") or "")
            stages = []

        normalized = (
            normalize_definition(
                raw_def,
                workflow_id=req.workflow_id,
                workflow_name=req.workflow_name,
            )
            if raw_def is not None
            else None
        )

        return WorkflowGenerateResult(
            reply=reply,
            summary=summary,
            stages=stages,
            definition=normalized,
            provider=provider_id,
            model=effective_model,
            usage=completion.usage.as_dict(),
        )

    def _resolve_default_model(self, provider_id: str) -> str:
        canonical = self._provider_factory.registry.canonical_id(provider_id)
        default_canonical = self._provider_factory.registry.canonical_id(self._default_chat_provider)
        if canonical == default_canonical and self._default_chat_model:
            return self._default_chat_model
        spec = self._provider_factory.registry.get(provider_id)
        if spec is not None:
            models = spec.models_for("chat")
            if models:
                return models[0].id
        return self._default_chat_model
