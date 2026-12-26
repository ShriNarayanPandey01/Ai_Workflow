from __future__ import annotations

import json
import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from ai_workflow.providers.chat import (
    ChatProvider,
    FakeChatProvider,
    OpenAICompatibleChatProvider,
)
from ai_workflow.providers.image import (
    FakeImageProvider,
    ImageProvider,
    OpenAICompatibleImageProvider,
)

Capability = Literal["chat", "image", "embedding"]

_HERE = Path(__file__).resolve()
DEFAULT_REGISTRY_PATH = (
    _HERE.parents[5] / "contracts" / "providers" / "registry.json"
    if len(_HERE.parents) > 5
    else Path("/contracts/providers/registry.json")
)


@dataclass(frozen=True, slots=True)
class ModelSpec:
    id: str
    display_name: str
    default_max_output_tokens: int | None = None
    pricing: dict[str, float] | None = None


@dataclass(frozen=True, slots=True)
class ProviderSpec:
    id: str
    display_name: str
    api_style: str
    default_base_url: str
    api_key_envs: tuple[str, ...]
    capabilities: frozenset[str]
    model_format: str
    native_base_url: str | None = None
    aliases: tuple[str, ...] = ()
    models: dict[str, tuple[ModelSpec, ...]] = field(default_factory=dict)

    def supports(self, capability: str) -> bool:
        return capability in self.capabilities

    def models_for(self, capability: str) -> tuple[ModelSpec, ...]:
        return self.models.get(capability, ())

    def model_spec(self, capability: str, model_id: str) -> ModelSpec | None:
        normalized = model_id.strip()
        for spec in self.models_for(capability):
            if spec.id == normalized:
                return spec
        return None


class ProviderRegistry:
    """Loads provider metadata from ``contracts/providers/registry.json``."""

    def __init__(self, providers: tuple[ProviderSpec, ...]) -> None:
        self._providers = providers
        self._by_id: dict[str, ProviderSpec] = {}
        for spec in providers:
            self._by_id[spec.id.lower()] = spec
            for alias in spec.aliases:
                self._by_id[alias.lower()] = spec

    @classmethod
    def load(cls, contracts_root: Path | None = None) -> ProviderRegistry:
        path = (
            contracts_root / "providers" / "registry.json"
            if contracts_root is not None
            else DEFAULT_REGISTRY_PATH
        )
        raw = json.loads(path.read_text(encoding="utf-8"))
        specs: list[ProviderSpec] = []
        for item in raw.get("providers", []):
            models_map: dict[str, tuple[ModelSpec, ...]] = {}
            raw_models = item.get("models") or {}
            for capability, entries in raw_models.items():
                models_map[str(capability)] = tuple(
                    ModelSpec(
                        id=str(entry["id"]),
                        display_name=str(entry["display_name"]),
                        default_max_output_tokens=(
                            int(entry["default_max_output_tokens"])
                            if entry.get("default_max_output_tokens") is not None
                            else None
                        ),
                        pricing=(
                            {k: float(v) for k, v in entry["pricing"].items()}
                            if isinstance(entry.get("pricing"), dict)
                            else None
                        ),
                    )
                    for entry in (entries or [])
                )
            specs.append(
                ProviderSpec(
                    id=str(item["id"]),
                    display_name=str(item["display_name"]),
                    api_style=str(item["api_style"]),
                    default_base_url=str(item["default_base_url"]).rstrip("/"),
                    native_base_url=(
                        str(item["native_base_url"]).rstrip("/")
                        if item.get("native_base_url")
                        else None
                    ),
                    api_key_envs=tuple(str(name) for name in item.get("api_key_envs", [])),
                    aliases=tuple(str(alias).lower() for alias in item.get("aliases", [])),
                    capabilities=frozenset(str(cap) for cap in item.get("capabilities", [])),
                    model_format=str(item.get("model_format", "raw")),
                    models=models_map,
                )
            )
        return cls(tuple(specs))

    @property
    def providers(self) -> tuple[ProviderSpec, ...]:
        return self._providers

    def list_for_capability(self, capability: str) -> tuple[ProviderSpec, ...]:
        return tuple(spec for spec in self._providers if spec.supports(capability))

    def get(self, provider_id: str | None) -> ProviderSpec | None:
        if not provider_id:
            return None
        return self._by_id.get(provider_id.strip().lower())

    def canonical_id(self, provider_id: str | None) -> str:
        raw = (provider_id or "").strip().lower()
        spec = self.get(raw)
        return spec.id if spec is not None else raw

    def resolve_base_url(
        self,
        provider_id: str | None,
        override_base_url: str | None = None,
        *,
        native: bool = False,
    ) -> str:
        if override_base_url and override_base_url.strip():
            return override_base_url.strip().rstrip("/")
        spec = self.get(provider_id)
        if spec is not None:
            if native and spec.native_base_url:
                return spec.native_base_url
            return spec.default_base_url
        zenmux = self.get("zenmux")
        return zenmux.default_base_url if zenmux is not None else "https://zenmux.ai/api/v1"

    def resolve_api_key(
        self,
        provider_id: str | None,
        known_keys: Mapping[str, str | None] | None = None,
        *,
        environ: Mapping[str, str] | None = None,
    ) -> str | None:
        """Resolve an API key from ``known_keys`` first, then ``environ``."""
        env = environ if environ is not None else os.environ
        spec = self.get(provider_id)
        if spec is not None:
            env_names = spec.api_key_envs
        else:
            # Unknown custom routing provider (e.g. "example-provider" on ZenMux)
            # falls back to ZenMux / DeepSeek router keys.
            zenmux = self.get("zenmux")
            env_names = zenmux.api_key_envs if zenmux is not None else ()
        for env_name in env_names:
            if known_keys is not None and env_name in known_keys:
                val = known_keys[env_name]
                if val and val.strip():
                    return val.strip()
                continue
            env_val = env.get(env_name)
            if env_val and env_val.strip():
                return env_val.strip()
        return None

    def normalize_model(
        self,
        provider_id: str | None,
        model_id: str,
    ) -> str:
        """Normalize a model ID according to the provider's routing format."""
        model = model_id.strip()
        raw_provider = (provider_id or "").strip()
        spec = self.get(raw_provider)
        if spec is not None and spec.model_format == "raw":
            return model
        if "/" not in model:
            model = f"deepseek/{model}"
        if (
            raw_provider.lower() not in {"", "zenmux", "zenmusk", "deepseek"}
            and ":" not in model
        ):
            model = f"{model}:{raw_provider}"
        return model


class ProviderFactory:
    """Creates and caches per-(provider, base_url, api_key) provider clients."""

    def __init__(
        self,
        *,
        registry: ProviderRegistry,
        env_keys: Mapping[str, str | None] | None = None,
        fake_llm: bool = False,
        fake_image: bool = False,
        default_chat_provider: str = "meta",
        default_chat_base_url: str | None = None,
        default_image_provider: str = "meta",
        default_image_base_url: str | None = None,
    ) -> None:
        self._registry = registry
        self._env_keys = dict(env_keys) if env_keys is not None else None
        self._fake_llm = fake_llm
        self._fake_image = fake_image
        self._default_chat_provider = default_chat_provider
        self._default_chat_base_url = default_chat_base_url
        self._default_image_provider = default_image_provider
        self._default_image_base_url = default_image_base_url
        self._chat_cache: dict[tuple[str, str, str], OpenAICompatibleChatProvider] = {}
        self._image_cache: dict[tuple[str, str, str], OpenAICompatibleImageProvider] = {}
        self._fake_chat = FakeChatProvider()
        self._fake_img = FakeImageProvider()

    @property
    def registry(self) -> ProviderRegistry:
        return self._registry

    @property
    def default_chat_provider(self) -> str:
        return self._default_chat_provider

    @property
    def default_image_provider(self) -> str:
        return self._default_image_provider

    def get_chat_provider(
        self,
        *,
        provider_id: str | None = None,
        api_key: str | None = None,
        base_url: str | None = None,
    ) -> ChatProvider:
        if self._fake_llm and api_key is None:
            return self._fake_chat
        effective_provider = provider_id or self._default_chat_provider
        spec = self._registry.get(effective_provider)
        if spec is not None and not spec.supports("chat"):
            msg = f"Provider '{spec.id}' does not support capability 'chat'"
            raise ValueError(msg)
        resolved_key = api_key or self._registry.resolve_api_key(
            effective_provider,
            self._env_keys,
        )
        if not resolved_key:
            key_hint = ", ".join(spec.api_key_envs) if spec is not None else effective_provider
            msg = f"No API key configured for chat provider '{effective_provider}' ({key_hint})"
            raise ValueError(msg)
        env_base = (
            self._default_chat_base_url
            if (provider_id is None or self._registry.canonical_id(provider_id) == self._registry.canonical_id(self._default_chat_provider))
            else None
        )
        resolved_base_url = self._registry.resolve_base_url(
            effective_provider,
            base_url or env_base,
        )
        # Never send server-owned environment keys to an untrusted custom endpoint.
        if api_key is None and base_url:
            trusted_urls = {
                url
                for url in (
                    spec.default_base_url if spec is not None else None,
                    spec.native_base_url if spec is not None else None,
                    self._registry.resolve_base_url(effective_provider, env_base),
                )
                if url
            }
            if resolved_base_url not in trusted_urls:
                msg = (
                    f"Custom base_url '{resolved_base_url}' for provider '{effective_provider}' "
                    "requires a project credential on credential_refs.provider"
                )
                raise ValueError(msg)
        canonical = self._registry.canonical_id(effective_provider)
        cache_key = (canonical, resolved_base_url, resolved_key)
        client = self._chat_cache.get(cache_key)
        if client is None:
            client = OpenAICompatibleChatProvider(
                api_key=resolved_key,
                base_url=resolved_base_url,
            )
            self._chat_cache[cache_key] = client
        return client

    def get_image_provider(
        self,
        *,
        provider_id: str | None = None,
        api_key: str | None = None,
        base_url: str | None = None,
    ) -> ImageProvider:
        if self._fake_image and api_key is None:
            return self._fake_img
        effective_provider = provider_id or self._default_image_provider
        spec = self._registry.get(effective_provider)
        if spec is not None and not spec.supports("image"):
            msg = f"Provider '{spec.id}' does not support capability 'image'"
            raise ValueError(msg)
        resolved_key = api_key or self._registry.resolve_api_key(
            effective_provider,
            self._env_keys,
        )
        if not resolved_key:
            key_hint = ", ".join(spec.api_key_envs) if spec is not None else effective_provider
            msg = f"No API key configured for image provider '{effective_provider}' ({key_hint})"
            raise ValueError(msg)
        env_base = (
            self._default_image_base_url
            if (provider_id is None or self._registry.canonical_id(provider_id) == self._registry.canonical_id(self._default_image_provider))
            else None
        )
        resolved_base_url = self._registry.resolve_base_url(
            effective_provider,
            base_url or env_base,
        )
        # Never send server-owned environment keys to an untrusted custom endpoint.
        if api_key is None and base_url:
            trusted_urls = {
                url
                for url in (
                    spec.default_base_url if spec is not None else None,
                    spec.native_base_url if spec is not None else None,
                    self._registry.resolve_base_url(effective_provider, env_base),
                )
                if url
            }
            if resolved_base_url not in trusted_urls:
                msg = (
                    f"Custom base_url '{resolved_base_url}' for provider '{effective_provider}' "
                    "requires a project credential on credential_refs.provider"
                )
                raise ValueError(msg)
        canonical = self._registry.canonical_id(effective_provider)
        cache_key = (canonical, resolved_base_url, resolved_key)
        client = self._image_cache.get(cache_key)
        if client is None:
            client = OpenAICompatibleImageProvider(
                api_key=resolved_key,
                base_url=resolved_base_url,
            )
            self._image_cache[cache_key] = client
        return client

    async def aclose(self) -> None:
        for chat_client in self._chat_cache.values():
            await chat_client.aclose()
        for img_client in self._image_cache.values():
            await img_client.aclose()
        self._chat_cache.clear()
        self._image_cache.clear()
