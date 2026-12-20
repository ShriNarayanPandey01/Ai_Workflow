from __future__ import annotations

import base64
from pathlib import Path

from ai_workflow.contracts.common.types import JsonValue
from ai_workflow.nodes.base import ExecutionContext, NodeResult, TransientNodeError
from ai_workflow.providers.image import (
    FakeImageProvider,
    ImageProvider,
    ImageRequest,
    OpenAICompatibleImageProvider,
    TransientImageError,
)
from ai_workflow.providers.registry import ProviderFactory
from ai_workflow.runtime.persistence.artifact_store import ArtifactStore, InMemoryArtifactStore
from ai_workflow.security.credentials import CredentialResolver


class ImageGenerateNodeExecutor:
    node_type = "ai.image-generate@1"

    def __init__(
        self,
        provider: ImageProvider | None = None,
        credential_resolver: CredentialResolver | None = None,
        artifact_store: ArtifactStore | None = None,
        artifact_dir: Path | None = None,
        default_base_url: str = "https://api.meta.ai/v1",
        provider_factory: ProviderFactory | None = None,
        default_provider_id: str | None = None,
    ) -> None:
        self._default_provider = provider or FakeImageProvider()
        self._credential_resolver = credential_resolver
        self._artifact_store = artifact_store or InMemoryArtifactStore()
        self._artifact_dir = artifact_dir
        self._default_base_url = default_base_url.rstrip("/")
        self._provider_factory = provider_factory
        self._default_provider_id = default_provider_id

    async def execute(
        self,
        context: ExecutionContext,
        config: dict[str, JsonValue],
        inputs: dict[str, JsonValue],
    ) -> NodeResult:
        model = config.get("model") or "muse-image-2.0"
        if not isinstance(model, str) or not model:
            msg = "ai.image-generate@1 requires config.model"
            raise ValueError(msg)

        prompt_input = inputs.get("prompt")
        if isinstance(prompt_input, dict):
            raw_prompt = prompt_input.get("text") or prompt_input.get("prompt")
        elif isinstance(prompt_input, str):
            raw_prompt = prompt_input
        else:
            raw_prompt = None

        if not isinstance(raw_prompt, str) or not raw_prompt.strip():
            msg = "ai.image-generate@1 requires non-empty prompt text on input port 'prompt'"
            raise ValueError(msg)

        raw_provider_id = config.get("provider")
        provider_id = (
            raw_provider_id.strip()
            if isinstance(raw_provider_id, str) and raw_provider_id.strip()
            else self._default_provider_id
        )
        raw_base_url = config.get("base_url")
        override_base_url = (
            raw_base_url.strip()
            if isinstance(raw_base_url, str) and raw_base_url.strip()
            else None
        )

        provider = self._default_provider
        resolver = context.credential_resolver or self._credential_resolver
        if resolver is not None and context.credential_refs:
            slots = list(context.credential_refs.keys()) or ["provider"]
            resolved = await resolver.resolve(
                run_id=context.run_id,
                node_id=context.node_id,
                workflow_version_id=context.workflow_version_id,
                slots=slots,
            )
            api_key = resolved.get("provider")
            if api_key:
                if self._provider_factory is not None:
                    provider = self._provider_factory.get_image_provider(
                        provider_id=provider_id,
                        api_key=api_key,
                        base_url=override_base_url,
                    )
                else:
                    base_url = override_base_url or self._default_base_url
                    provider = OpenAICompatibleImageProvider(api_key=api_key, base_url=base_url)
        elif self._provider_factory is not None and (provider_id or override_base_url):
            provider = self._provider_factory.get_image_provider(
                provider_id=provider_id,
                base_url=override_base_url,
            )

        size = str(config.get("size") or "1024x1024")
        timeout_seconds = config.get("timeout_seconds", 120)
        request = ImageRequest(
            prompt=raw_prompt.strip(),
            model=model,
            size=size,
            timeout_seconds=int(timeout_seconds) if isinstance(timeout_seconds, int) else 120,
        )

        try:
            result = await provider.generate(request)
        except TransientImageError as exc:
            msg = f"Image provider transient failure: {exc}"
            raise TransientNodeError(msg) from exc

        artifact_ref = self._artifact_store.put(
            {
                "content_type": result.content_type,
                "output_format": result.output_format,
                "size": result.size,
                "model": result.model,
                "prompt": raw_prompt.strip(),
                "b64_data": base64.b64encode(result.image_bytes).decode("ascii"),
            }
        )
        if self._artifact_dir is not None:
            self._artifact_dir.mkdir(parents=True, exist_ok=True)
            img_path = self._artifact_dir / f"{artifact_ref}.{result.output_format}"
            img_path.write_bytes(result.image_bytes)

        return NodeResult(
            outputs={
                "image": {
                    "artifact_ref": artifact_ref,
                    "content_type": result.content_type,
                    "output_format": result.output_format,
                    "size": result.size,
                    "model": result.model,
                    "byte_length": len(result.image_bytes),
                    "prompt": raw_prompt.strip(),
                }
            }
        )
