from __future__ import annotations

import json
from pathlib import Path

import jsonschema
import pytest

from ai_workflow.config.settings import DEFAULT_CONTRACTS_ROOT
from ai_workflow.providers.chat import OpenAICompatibleChatProvider
from ai_workflow.providers.image import OpenAICompatibleImageProvider
from ai_workflow.providers.registry import ProviderFactory, ProviderRegistry


def test_provider_registry_matches_schema() -> None:
    registry_path = DEFAULT_CONTRACTS_ROOT / "providers" / "registry.json"
    schema_path = DEFAULT_CONTRACTS_ROOT / "providers" / "registry.schema.json"
    registry_doc = json.loads(registry_path.read_text(encoding="utf-8"))
    schema_doc = json.loads(schema_path.read_text(encoding="utf-8"))
    jsonschema.validate(instance=registry_doc, schema=schema_doc)


def test_aliases_and_capabilities() -> None:
    registry = ProviderRegistry.load(DEFAULT_CONTRACTS_ROOT)
    assert registry.canonical_id("google") == "gemini"
    assert registry.canonical_id("zenmusk") == "zenmux"
    assert registry.canonical_id("deepseek") == "zenmux"
    assert registry.canonical_id("meta") == "meta"

    image_ids = {spec.id for spec in registry.list_for_capability("image")}
    assert {"meta", "gemini", "openai"}.issubset(image_ids)
    assert "zenmux" not in image_ids

    embedding_ids = {spec.id for spec in registry.list_for_capability("embedding")}
    assert "gemini" in embedding_ids


def test_model_normalization() -> None:
    registry = ProviderRegistry.load(DEFAULT_CONTRACTS_ROOT)
    assert registry.normalize_model("meta", "muse-ember-1.1") == "muse-ember-1.1"
    assert registry.normalize_model("gemini", "gemini-3.5-flash") == "gemini-3.5-flash"
    assert registry.normalize_model("google", "gemini-3.5-flash") == "gemini-3.5-flash"
    assert registry.normalize_model("openai", "gpt-4o-mini") == "gpt-4o-mini"
    assert (
        registry.normalize_model("example-provider", "deepseek-v4-pro")
        == "deepseek/deepseek-v4-pro:example-provider"
    )


def test_resolve_api_key_prefers_known_keys_then_environ(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    registry = ProviderRegistry.load(DEFAULT_CONTRACTS_ROOT)
    monkeypatch.setenv("GOOGLE_API_KEY", "google-env-key")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    assert registry.resolve_api_key("gemini", {"GEMINI_API_KEY": None, "GOOGLE_API_KEY": "google-override"}) == "google-override"
    assert registry.resolve_api_key("gemini", {}) == "google-env-key"
    assert registry.resolve_api_key("meta", {"META_API_KEY": "meta-secret"}) == "meta-secret"


def test_provider_factory_caches_and_checks_capability() -> None:
    registry = ProviderRegistry.load(DEFAULT_CONTRACTS_ROOT)
    factory = ProviderFactory(
        registry=registry,
        env_keys={"META_API_KEY": "meta-key", "OPENAI_API_KEY": "openai-key"},
        default_chat_provider="meta",
        default_image_provider="meta",
    )
    meta_a = factory.get_chat_provider(provider_id="meta")
    meta_b = factory.get_chat_provider(provider_id="meta")
    openai_chat = factory.get_chat_provider(provider_id="openai")
    meta_img = factory.get_image_provider(provider_id="meta")

    assert isinstance(meta_a, OpenAICompatibleChatProvider)
    assert meta_a is meta_b
    assert openai_chat is not meta_a
    assert isinstance(meta_img, OpenAICompatibleImageProvider)

    with pytest.raises(ValueError, match="does not support capability 'image'"):
        factory.get_image_provider(provider_id="zenmux")

    with pytest.raises(ValueError, match="No API key configured"):
        factory.get_chat_provider(provider_id="gemini")
