from __future__ import annotations

import base64
from dataclasses import dataclass
from typing import Protocol

import httpx

from ai_workflow.providers.retry import retry_provider_call
from ai_workflow.security.http_client import create_async_client


@dataclass(frozen=True, slots=True)
class ImageRequest:
    prompt: str
    model: str = "muse-image-2.0"
    size: str = "1024x1024"
    timeout_seconds: int = 120


@dataclass(frozen=True, slots=True)
class ImageResult:
    image_bytes: bytes
    content_type: str
    output_format: str
    size: str
    model: str


class ImageProvider(Protocol):
    async def generate(self, request: ImageRequest) -> ImageResult: ...


class TransientImageError(RuntimeError):
    """Provider error that may be retried."""

    def __init__(self, message: str, *, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


class FakeImageProvider:
    """Deterministic 1x1 PNG image provider for hermetic tests."""

    _ONE_BY_ONE_PNG = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="
    )

    def __init__(self) -> None:
        self.calls: list[ImageRequest] = []

    async def generate(self, request: ImageRequest) -> ImageResult:
        self.calls.append(request)
        return ImageResult(
            image_bytes=self._ONE_BY_ONE_PNG,
            content_type="image/png",
            output_format="png",
            size=request.size,
            model=request.model,
        )


class OpenAICompatibleImageProvider:
    """OpenAI-compatible /images/generations client (supports Meta Muse Image 2.0)."""

    def __init__(
        self,
        *,
        api_key: str,
        base_url: str = "https://api.meta.ai/v1",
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

    async def generate(self, request: ImageRequest) -> ImageResult:
        client = self._client or create_async_client()
        if self._client is None:
            self._client = client

        return await retry_provider_call(
            lambda: self._request_once(client, request),
            max_attempts=self._max_attempts,
            initial_backoff_ms=self._initial_backoff_ms,
            max_backoff_ms=self._max_backoff_ms,
            multiplier=self._multiplier,
            transient_error=TransientImageError,
        )

    async def _request_once(
        self,
        client: httpx.AsyncClient,
        request: ImageRequest,
    ) -> ImageResult:
        response = await client.post(
            f"{self._base_url}/images/generations",
            headers={
                "Authorization": f"Bearer {self._api_key}",
                "Content-Type": "application/json",
            },
            json={
                "model": request.model,
                "prompt": request.prompt,
                "size": request.size,
            },
            timeout=request.timeout_seconds,
        )

        if response.status_code == 429 or response.status_code in {500, 502, 503, 504}:
            raise TransientImageError(
                f"Transient image provider error: HTTP {response.status_code}",
                status_code=response.status_code,
            )
        if response.status_code >= 400:
            msg = f"Image provider error: HTTP {response.status_code}: {response.text}"
            raise RuntimeError(msg)

        payload = response.json()
        data = payload.get("data") or []
        if not data or not isinstance(data[0], dict):
            msg = "Image provider returned no image data"
            raise RuntimeError(msg)

        item = data[0]
        raw_output_format = payload.get("output_format")
        output_format = (
            str(raw_output_format).strip().lower()
            if isinstance(raw_output_format, str) and raw_output_format.strip()
            else None
        )
        size = str(payload.get("size") or request.size)

        b64_json = item.get("b64_json")
        if isinstance(b64_json, str) and b64_json:
            image_bytes = base64.b64decode(b64_json)
            fmt = output_format or _sniff_image_format(image_bytes)
            content_type = f"image/{'jpeg' if fmt == 'jpg' else fmt}"
            return ImageResult(
                image_bytes=image_bytes,
                content_type=content_type,
                output_format=fmt,
                size=size,
                model=request.model,
            )

        url = item.get("url")
        if isinstance(url, str) and url:
            img_resp = await client.get(url, timeout=request.timeout_seconds)
            if img_resp.status_code >= 400:
                msg = f"Failed to download generated image: HTTP {img_resp.status_code}"
                raise RuntimeError(msg)
            image_bytes = img_resp.content
            resp_ct = img_resp.headers.get("content-type", "").split(";", 1)[0].strip().lower()
            fmt = output_format or _format_from_content_type(resp_ct) or _sniff_image_format(image_bytes)
            content_type = resp_ct or f"image/{'jpeg' if fmt == 'jpg' else fmt}"
            return ImageResult(
                image_bytes=image_bytes,
                content_type=content_type,
                output_format=fmt,
                size=size,
                model=request.model,
            )

        msg = "Image provider response contained neither b64_json nor url"
        raise RuntimeError(msg)


def _format_from_content_type(content_type: str) -> str | None:
    if not content_type.startswith("image/"):
        return None
    subtype = content_type.split("/", 1)[1].split("+", 1)[0].strip().lower()
    if subtype == "jpeg":
        return "jpg"
    return subtype or None


def _sniff_image_format(data: bytes) -> str:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "gif"
    return "png"


def build_image_provider(
    *,
    fake_image: bool,
    api_key: str | None,
    base_url: str = "https://api.meta.ai/v1",
) -> ImageProvider:
    if fake_image:
        return FakeImageProvider()
    if not api_key:
        msg = "META_API_KEY is required when AIW_FAKE_IMAGE is false"
        raise RuntimeError(msg)
    return OpenAICompatibleImageProvider(api_key=api_key, base_url=base_url)
