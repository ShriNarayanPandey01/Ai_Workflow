from __future__ import annotations

import json
from uuid import uuid4

from fastapi.testclient import TestClient

from ai_workflow.api.app import create_app
from ai_workflow.config.settings import Settings
from ai_workflow.providers.chat import ChatCompletion, ChatRequest, ChatUsage
from ai_workflow.providers.registry import ProviderFactory


class _RecordingChatProvider:
    def __init__(self, response_text: str) -> None:
        self._response_text = response_text
        self.calls: list[ChatRequest] = []

    async def complete(self, request: ChatRequest) -> ChatCompletion:
        self.calls.append(request)
        return ChatCompletion(
            text=self._response_text,
            usage=ChatUsage(prompt_tokens=10, completion_tokens=20, total_tokens=30),
        )

    async def aclose(self) -> None:
        return None


def _settings_with_token(base: Settings, token: str | None) -> Settings:
    return base.model_copy(
        update={
            "internal_auth_token": token,
            "fake_llm": True,
            "chat_routing_provider": "gemini",
            "chat_model_id": "gemini-3.5-flash",
        }
    )


def _factory_with_provider(base: Settings, provider: _RecordingChatProvider) -> ProviderFactory:
    factory = ProviderFactory(
        registry=base.provider_registry(),
        env_keys={"GEMINI_API_KEY": "test-key"},
        fake_llm=True,
        default_chat_provider="gemini",
    )
    factory._fake_chat = provider  # type: ignore[assignment]
    return factory


def test_generate_requires_internal_auth(test_settings: Settings) -> None:
    settings = _settings_with_token(test_settings, "secret-token-123")
    app = create_app(settings=settings)
    with TestClient(app) as client:
        res = client.post(
            "/internal/v1/workflows/generate",
            json={"message": "Build a simple workflow", "workflow_id": str(uuid4())},
        )
        assert res.status_code == 401

        res_bad = client.post(
            "/internal/v1/workflows/generate",
            headers={"Authorization": "Bearer wrong-token"},
            json={"message": "Build a simple workflow", "workflow_id": str(uuid4())},
        )
        assert res_bad.status_code == 401


def test_generate_fails_closed_when_token_unset(test_settings: Settings) -> None:
    settings = _settings_with_token(test_settings, None)
    app = create_app(settings=settings)
    with TestClient(app) as client:
        res = client.post(
            "/internal/v1/workflows/generate",
            json={"message": "Build a workflow", "workflow_id": str(uuid4())},
        )
        assert res.status_code == 503


def test_generate_strips_fences_and_normalizes_non_uuid_ids(test_settings: Settings) -> None:
    wf_id = str(uuid4())
    llm_payload = {
        "reply": "I designed a two-node echo flow.",
        "summary": "Echo input to output.",
        "stages": ["Input", "Output"],
        "definition": {
            "nodes": [
                {
                    "id": "input_1",
                    "type": "data.input@1",
                    "metadata": {"label": "Start"},
                    "config": {},
                },
                {
                    "id": "output_1",
                    "type": "data.output@1",
                    "metadata": {"label": "End"},
                    "config": {},
                    "input_bindings": [
                        {
                            "target_port": "value",
                            "target_path": "/",
                            "source_node_id": "input_1",
                            "source_port": "value",
                            "source_path": "/",
                        }
                    ],
                },
            ],
            "edges": [
                {
                    "id": "edge_1",
                    "source_node_id": "input_1",
                    "source_port": "value",
                    "target_node_id": "output_1",
                    "target_port": "value",
                }
            ],
        },
    }
    fenced = f"```json\n{json.dumps(llm_payload)}\n```"
    provider = _RecordingChatProvider(fenced)
    settings = _settings_with_token(test_settings, "secret-token-123")
    app = create_app(settings=settings, provider_factory=_factory_with_provider(settings, provider))

    with TestClient(app) as client:
        res = client.post(
            "/internal/v1/workflows/generate",
            headers={"Authorization": "Bearer secret-token-123"},
            json={"message": "Echo input to output", "workflow_id": wf_id, "workflow_name": "Echo"},
        )
        assert res.status_code == 200
        body = res.json()
        assert body["reply"] == "I designed a two-node echo flow."
        assert body["stages"] == ["Input", "Output"]
        defn = body["definition"]
        assert defn["workflow_id"] == wf_id
        assert defn["name"] == "Echo"
        assert defn["schema_version"] == "1.0"
        n0, n1 = defn["nodes"]
        assert n0["id"] != "input_1"
        assert len(n0["id"]) == 36
        assert defn["edges"][0]["source_node_id"] == n0["id"]
        assert defn["edges"][0]["target_node_id"] == n1["id"]
        assert n1["input_bindings"][0]["source_node_id"] == n0["id"]
        assert n1["input_bindings"][0]["origin"] == "user"


def test_generate_repair_mode_includes_validation_errors_and_history(test_settings: Settings) -> None:
    provider = _RecordingChatProvider(
        json.dumps(
            {
                "reply": "What topic should the workflow process?",
                "summary": "",
                "stages": [],
                "definition": None,
            }
        )
    )
    settings = _settings_with_token(test_settings, "secret-token-123")
    app = create_app(settings=settings, provider_factory=_factory_with_provider(settings, provider))

    with TestClient(app) as client:
        res = client.post(
            "/internal/v1/workflows/generate",
            headers={"Authorization": "Bearer secret-token-123"},
            json={
                "message": "Fix it",
                "workflow_id": str(uuid4()),
                "history": [{"role": "user", "content": "Create a YouTube workflow"}],
                "current_definition": {"nodes": [], "edges": []},
                "validation_errors": [{"code": "EMPTY_GRAPH", "message": "At least one input node required"}],
            },
        )
        assert res.status_code == 200
        assert res.json()["definition"] is None
        sent_messages = provider.calls[0].messages
        assert any(m.content == "Create a YouTube workflow" for m in sent_messages)
        assert "EMPTY_GRAPH" in sent_messages[-1].content
        assert "VALIDATION ERRORS" in sent_messages[-1].content


def test_generate_invalid_llm_json_returns_422(test_settings: Settings) -> None:
    provider = _RecordingChatProvider("Sorry I cannot produce JSON here.")
    settings = _settings_with_token(test_settings, "secret-token-123")
    app = create_app(settings=settings, provider_factory=_factory_with_provider(settings, provider))

    with TestClient(app) as client:
        res = client.post(
            "/internal/v1/workflows/generate",
            headers={"Authorization": "Bearer secret-token-123"},
            json={"message": "Build something", "workflow_id": str(uuid4())},
        )
        assert res.status_code == 422
