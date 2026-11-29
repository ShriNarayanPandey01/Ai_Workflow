from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol

import httpx

from ai_workflow.providers.retry import retry_provider_call
from ai_workflow.security.http_client import create_async_client


@dataclass(frozen=True, slots=True)
class ToolDefinition:
    name: str
    description: str
    parameters: dict[str, Any]


@dataclass(frozen=True, slots=True)
class ToolCall:
    id: str
    name: str
    arguments: dict[str, Any]
    extra_content: dict[str, Any] | None = None


@dataclass(frozen=True, slots=True)
class ChatMessage:
    role: str
    content: str
    tool_call_id: str | None = None
    tool_calls: tuple[ToolCall, ...] = ()


@dataclass(frozen=True, slots=True)
class ChatUsage:
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0

    def as_dict(self) -> dict[str, int]:
        return {
            "prompt_tokens": self.prompt_tokens,
            "completion_tokens": self.completion_tokens,
            "total_tokens": self.total_tokens,
        }


@dataclass(frozen=True, slots=True)
class ChatCompletion:
    text: str
    usage: ChatUsage
    tool_calls: tuple[ToolCall, ...] = ()


@dataclass(frozen=True, slots=True)
class ChatRequest:
    model: str
    messages: list[ChatMessage]
    temperature: float | None = None
    max_output_tokens: int | None = None
    response_format: str = "text"
    timeout_seconds: int = 240
    tools: list[ToolDefinition] | None = None


class ChatProvider(Protocol):
    async def complete(self, request: ChatRequest) -> ChatCompletion: ...


class FakeChatProvider:
    """Deterministic provider for hermetic tests."""

    def __init__(self, *, response_text: str = "fake-response") -> None:
        self.response_text = response_text
        self.calls: list[ChatRequest] = []

    async def complete(self, request: ChatRequest) -> ChatCompletion:
        self.calls.append(request)
        prompt_tokens = sum(len(message.content) for message in request.messages)
        completion_tokens = len(self.response_text)
        return ChatCompletion(
            text=self.response_text,
            usage=ChatUsage(
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                total_tokens=prompt_tokens + completion_tokens,
            ),
        )


class TransientChatError(RuntimeError):
    """Provider error that may be retried."""

    def __init__(self, message: str, *, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class OpenAICompatibleChatProvider:
    """OpenAI-compatible chat completions client with bounded retries."""

    def __init__(
        self,
        *,
        api_key: str,
        base_url: str = "https://zenmux.ai/api/v1",
        client: httpx.AsyncClient | None = None,
        max_attempts: int = 3,
        initial_backoff_ms: int = 250,
        max_backoff_ms: int = 5000,
        multiplier: float = 2.0,
    ) -> None:
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")
        self._client = client
        self._owns_client = client is None
        self._max_attempts = max(1, max_attempts)
        self._initial_backoff_ms = initial_backoff_ms
        self._max_backoff_ms = max_backoff_ms
        self._multiplier = multiplier

    async def aclose(self) -> None:
        if self._owns_client and self._client is not None:
            await self._client.aclose()

    async def complete(self, request: ChatRequest) -> ChatCompletion:
        client = self._client or create_async_client()
        if self._client is None:
            self._client = client

        return await retry_provider_call(
            lambda: self._request_once(client, request),
            max_attempts=self._max_attempts,
            initial_backoff_ms=self._initial_backoff_ms,
            max_backoff_ms=self._max_backoff_ms,
            multiplier=self._multiplier,
            transient_error=TransientChatError,
        )

    async def _request_once(
        self,
        client: httpx.AsyncClient,
        request: ChatRequest,
    ) -> ChatCompletion:
        import json

        serialized_messages: list[dict[str, Any]] = []
        for message in request.messages:
            msg_payload: dict[str, Any] = {"role": message.role, "content": message.content}
            if message.tool_call_id is not None:
                msg_payload["tool_call_id"] = message.tool_call_id
            if message.tool_calls:
                serialized_tcs: list[dict[str, Any]] = []
                for tc in message.tool_calls:
                    tc_payload: dict[str, Any] = {
                        "id": tc.id,
                        "type": "function",
                        "function": {
                            "name": tc.name,
                            "arguments": json.dumps(tc.arguments),
                        },
                    }
                    if tc.extra_content is not None:
                        tc_payload["extra_content"] = tc.extra_content
                    serialized_tcs.append(tc_payload)
                msg_payload["tool_calls"] = serialized_tcs
            serialized_messages.append(msg_payload)

        body: dict[str, Any] = {
            "model": request.model,
            "messages": serialized_messages,
        }
        if request.tools:
            body["tools"] = [
                {
                    "type": "function",
                    "function": {
                        "name": tool.name,
                        "description": tool.description,
                        "parameters": tool.parameters,
                    },
                }
                for tool in request.tools
            ]
        if request.temperature is not None:
            body["temperature"] = request.temperature
        if request.max_output_tokens is not None:
            body["max_tokens"] = request.max_output_tokens
        if request.response_format == "json_object":
            body["response_format"] = {"type": "json_object"}

        response = await client.post(
            f"{self._base_url}/chat/completions",
            headers={
                "Authorization": f"Bearer {self._api_key}",
                "Content-Type": "application/json",
            },
            json=body,
            timeout=request.timeout_seconds,
        )

        if response.status_code == 429 or response.status_code in {500, 502, 503, 504}:
            raise TransientChatError(
                f"Transient provider error: HTTP {response.status_code}",
                status_code=response.status_code,
            )
        if response.status_code >= 400:
            msg = f"Chat provider error: HTTP {response.status_code}: {response.text}"
            raise RuntimeError(msg)

        payload = response.json()
        choices = payload.get("choices") or []
        if not choices:
            msg = "Chat provider returned no choices"
            raise RuntimeError(msg)
        message = choices[0].get("message") or {}
        raw_tool_calls = message.get("tool_calls") or []
        parsed_tool_calls: list[ToolCall] = []
        for raw_tc in raw_tool_calls:
            if not isinstance(raw_tc, dict):
                continue
            fn = raw_tc.get("function") or {}
            tc_name = fn.get("name")
            tc_args_raw = fn.get("arguments", "{}")
            if isinstance(tc_args_raw, str):
                try:
                    tc_args = json.loads(tc_args_raw) if tc_args_raw else {}
                except json.JSONDecodeError:
                    tc_args = {}
            elif isinstance(tc_args_raw, dict):
                tc_args = tc_args_raw
            else:
                tc_args = {}
            if isinstance(tc_name, str) and tc_name:
                extra_content = raw_tc.get("extra_content")
                parsed_tool_calls.append(
                    ToolCall(
                        id=str(raw_tc.get("id") or ""),
                        name=tc_name,
                        arguments=tc_args if isinstance(tc_args, dict) else {},
                        extra_content=extra_content if isinstance(extra_content, dict) else None,
                    )
                )

        text = message.get("content")
        if text is None and parsed_tool_calls:
            text = ""
        if not isinstance(text, str):
            msg = "Chat provider returned empty content"
            raise RuntimeError(msg)

        usage_raw = payload.get("usage") or {}
        usage = ChatUsage(
            prompt_tokens=int(usage_raw.get("prompt_tokens") or 0),
            completion_tokens=int(usage_raw.get("completion_tokens") or 0),
            total_tokens=int(usage_raw.get("total_tokens") or 0),
        )
        return ChatCompletion(text=text, usage=usage, tool_calls=tuple(parsed_tool_calls))


def is_retryable_status(status_code: int) -> bool:
    return status_code == 429 or status_code in {500, 502, 503, 504}


def build_chat_provider(
    *,
    fake_llm: bool = False,
    api_key: str | None = None,
    base_url: str = "https://zenmux.ai/api/v1",
) -> ChatProvider:
    """Select Fake or ZenMux's OpenAI-compatible chat provider."""
    if fake_llm or not api_key:
        return FakeChatProvider()
    return OpenAICompatibleChatProvider(api_key=api_key, base_url=base_url)
