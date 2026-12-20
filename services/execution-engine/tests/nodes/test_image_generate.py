from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import pytest

from ai_workflow.config.settings import DEFAULT_CONTRACTS_ROOT
from ai_workflow.nodes.ai.chat_model import ChatModelNodeExecutor
from ai_workflow.nodes.ai.image_generate import ImageGenerateNodeExecutor
from ai_workflow.nodes.base import ExecutionContext
from ai_workflow.providers.chat import FakeChatProvider
from ai_workflow.providers.image import FakeImageProvider
from ai_workflow.providers.registry import ProviderFactory, ProviderRegistry
from ai_workflow.runtime.persistence.artifact_store import InMemoryArtifactStore


@pytest.mark.asyncio
async def test_image_generate_node_saves_artifact_and_file(tmp_path: Path) -> None:
    store = InMemoryArtifactStore()
    fake = FakeImageProvider()
    executor = ImageGenerateNodeExecutor(
        provider=fake,
        artifact_store=store,
        artifact_dir=tmp_path,
    )
    ctx = ExecutionContext(
        run_id=uuid4(),
        workspace_id=uuid4(),
        project_id=uuid4(),
        workflow_version_id=uuid4(),
        node_id=uuid4(),
        attempt=1,
    )
    result = await executor.execute(
        ctx,
        config={"model": "muse-image-2.0", "size": "1024x1024"},
        inputs={"prompt": {"text": "Studio desk with neon lighting"}},
    )
    img = result.outputs["image"]
    assert isinstance(img, dict)
    assert img["model"] == "muse-image-2.0"
    assert img["content_type"] == "image/png"
    assert (tmp_path / f"{img['artifact_ref']}.png").is_file()
    assert len(fake.calls) == 1


@pytest.mark.asyncio
async def test_chat_node_normalizes_model_using_provider_factory() -> None:
    registry = ProviderRegistry.load(DEFAULT_CONTRACTS_ROOT)
    factory = ProviderFactory(
        registry=registry,
        fake_llm=True,
        default_chat_provider="meta",
    )
    executor = ChatModelNodeExecutor(
        provider=FakeChatProvider(),
        provider_factory=factory,
        default_provider_id="meta",
    )
    ctx = ExecutionContext(
        run_id=uuid4(),
        workspace_id=uuid4(),
        project_id=uuid4(),
        workflow_version_id=uuid4(),
        node_id=uuid4(),
        attempt=1,
    )
    result = await executor.execute(
        ctx,
        config={"provider": "gemini", "model": "gemini-3.5-flash"},
        inputs={"prompt": {"text": "hello"}},
    )
    assert result.outputs["response"]["text"] == "fake-response"
    assert factory._fake_chat.calls[0].model == "gemini-3.5-flash"
