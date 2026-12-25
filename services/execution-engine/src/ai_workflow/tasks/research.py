from __future__ import annotations

import re
from html.parser import HTMLParser
from time import monotonic
from urllib.parse import urlparse

import httpx

from ai_workflow.contracts.common.types import JsonValue
from ai_workflow.security.ssrf import SsrfError, validate_url
from ai_workflow.tasks.base import TaskCheckpoint, TaskContext, TaskResult

_MAX_FETCH_BYTES = 128_000
_MAX_SNIPPET_CHARS = 600
_DEFAULT_MAX_SOURCES = 5
_DEFAULT_TIMEOUT_SECONDS = 12.0


class _ReadableTextExtractor(HTMLParser):
    """Dependency-free HTML -> readable text extractor that skips scripts/styles."""

    def __init__(self) -> None:
        super().__init__()
        self._skip_depth = 0
        self._in_title = False
        self.title_parts: list[str] = []
        self.text_parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        del attrs
        lower = tag.lower()
        if lower in {"script", "style", "noscript", "svg"}:
            self._skip_depth += 1
        elif lower == "title":
            self._in_title = True

    def handle_endtag(self, tag: str) -> None:
        lower = tag.lower()
        if lower in {"script", "style", "noscript", "svg"} and self._skip_depth > 0:
            self._skip_depth -= 1
        elif lower == "title":
            self._in_title = False

    def handle_data(self, data: str) -> None:
        if self._skip_depth > 0:
            return
        cleaned = " ".join(data.split())
        if not cleaned:
            return
        if self._in_title:
            self.title_parts.append(cleaned)
        else:
            self.text_parts.append(cleaned)


def extract_readable_text(raw: str, *, content_type: str = "text/html") -> tuple[str | None, str]:
    """Return ``(title, snippet)`` from HTML or plain-text responses."""
    if "html" in content_type.lower() or "<html" in raw[:512].lower():
        parser = _ReadableTextExtractor()
        parser.feed(raw)
        title = " ".join(parser.title_parts).strip() or None
        body = " ".join(parser.text_parts).strip()
    else:
        title = None
        body = " ".join(raw.split()).strip()
    snippet = body[:_MAX_SNIPPET_CHARS].rstrip()
    return title, snippet


def _normalize_seed_source(entry: JsonValue) -> tuple[str | None, str | None]:
    if isinstance(entry, str) and entry.strip():
        return entry.strip(), None
    if isinstance(entry, dict):
        url = entry.get("url")
        title = entry.get("title")
        if isinstance(url, str) and url.strip():
            clean_title = (
                str(title).strip() if isinstance(title, str) and title.strip() else None
            )
            return url.strip(), clean_title
    return None, None


def _build_query_terms(question: str) -> set[str]:
    return {tok for tok in re.findall(r"[a-zA-Z0-9]{4,}", question.lower())}


def _score_relevance(snippet: str, terms: set[str]) -> float:
    if not terms or not snippet:
        return 0.0
    lower = snippet.lower()
    hits = sum(1 for term in terms if term in lower)
    return round(hits / len(terms), 2)


class DeepResearchTaskExecutor:
    """F15 durable research task: SSRF-safe fetching, checkpoint-resumable, cited summary."""

    task_type = "research.deep-research@1"

    def __init__(self, http_client: httpx.AsyncClient | None = None) -> None:
        self._http_client = http_client

    async def run(
        self,
        context: TaskContext,
        payload: dict[str, JsonValue],
        checkpoint: TaskCheckpoint | None,
    ) -> TaskResult:
        del context
        started = monotonic()
        request = payload.get("request")
        if not isinstance(request, dict):
            request = payload

        question = str(request.get("question", "")).strip()
        raw_sources = request.get("seed_sources")
        seed_sources = raw_sources if isinstance(raw_sources, list) else []

        scope = request.get("scope") if isinstance(request.get("scope"), dict) else {}
        max_sources_raw = payload.get("max_sources", scope.get("max_sources", _DEFAULT_MAX_SOURCES))
        max_sources = (
            max(1, min(int(max_sources_raw), 25))
            if isinstance(max_sources_raw, (int, float))
            else _DEFAULT_MAX_SOURCES
        )
        max_seconds_raw = payload.get("max_elapsed_seconds", scope.get("max_elapsed_seconds", 60))
        max_seconds = (
            max(1.0, float(max_seconds_raw))
            if isinstance(max_seconds_raw, (int, float))
            else 60.0
        )

        # Resume from checkpointed sources so retries never re-fetch completed URLs.
        completed_items: list[str] = []
        collected: list[dict[str, JsonValue]] = []
        warnings: list[str] = []
        if checkpoint is not None:
            raw_done = checkpoint.data.get("completed_items")
            if isinstance(raw_done, list):
                completed_items = [str(item) for item in raw_done]
            raw_collected = checkpoint.data.get("sources")
            if isinstance(raw_collected, list):
                collected = [s for s in raw_collected if isinstance(s, dict)]

        terms = _build_query_terms(question)
        bytes_fetched = 0
        provider_calls = 0
        budget_exhausted = False

        for entry in seed_sources[:max_sources]:
            if (monotonic() - started) >= max_seconds:
                budget_exhausted = True
                warnings.append("Elapsed time budget reached before all sources were fetched.")
                break

            url, hint_title = _normalize_seed_source(entry)
            if not url or url in completed_items:
                continue

            source_record = await self._fetch_source(url=url, hint_title=hint_title, terms=terms)
            provider_calls += 1
            if isinstance(source_record.get("warning"), str):
                warnings.append(str(source_record["warning"]))
            else:
                bytes_fetched += int(source_record.get("byte_length", 0) or 0)
                collected.append(
                    {
                        "url": source_record["url"],
                        "title": source_record["title"],
                        "snippet": source_record["snippet"],
                        "relevance": source_record["relevance"],
                    }
                )
            completed_items.append(url)

        if not collected and not seed_sources:
            warnings.append(
                "No seed_sources provided; summary reflects query framing only."
            )

        summary = _synthesize_summary(question=question, sources=collected)
        citation_coverage = round(len(collected) / len(seed_sources), 2) if seed_sources else 0.0
        completion_reason = "budget_exceeded" if budget_exhausted else "completed"

        report: dict[str, JsonValue] = {
            "artifact_ref": None,
            "executive_summary": summary,
            "sources": collected,
            "citation_coverage": citation_coverage,
            "unsupported_claim_warnings": warnings,
            "usage": {
                "sources_fetched": len(collected),
                "provider_calls": provider_calls,
                "bytes_fetched": bytes_fetched,
                "elapsed_ms": int(max(0.0, (monotonic() - started) * 1000)),
            },
            "completion_reason": completion_reason,
        }
        return TaskResult(
            outputs={"report": report},
            metadata={
                "completed_items": completed_items,
                "sources": collected,
            },
        )

    async def _fetch_source(
        self,
        *,
        url: str,
        hint_title: str | None,
        terms: set[str],
    ) -> dict[str, JsonValue]:
        try:
            await validate_url(url)
        except SsrfError as exc:
            return {"url": url, "warning": f"Blocked source {url}: {exc}"}

        owns_client = self._http_client is None
        client = self._http_client or httpx.AsyncClient(
            timeout=_DEFAULT_TIMEOUT_SECONDS,
            follow_redirects=False,
        )
        try:
            response = await client.get(url)
            if response.is_redirect and "location" in response.headers:
                next_url = str(response.url.join(response.headers["location"]))
                await validate_url(next_url)
                response = await client.get(next_url)
            response.raise_for_status()
            raw_bytes = response.content[:_MAX_FETCH_BYTES]
            content_type = response.headers.get("content-type", "text/html")
            decoded = raw_bytes.decode("utf-8", errors="replace")
            extracted_title, snippet = extract_readable_text(decoded, content_type=content_type)
            title = hint_title or extracted_title or urlparse(url).netloc or url
            return {
                "url": url,
                "title": title,
                "snippet": snippet,
                "relevance": _score_relevance(snippet, terms),
                "byte_length": len(raw_bytes),
            }
        except (SsrfError, httpx.HTTPError) as exc:
            return {"url": url, "warning": f"Failed to fetch {url}: {exc}"}
        finally:
            if owns_client:
                await client.aclose()


def _synthesize_summary(*, question: str, sources: list[dict[str, JsonValue]]) -> str:
    heading = f"## Research Brief: {question or 'Untitled Topic'}"
    if not sources:
        return (
            f"{heading}\n\n"
            "No external sources were fetched. Add `seed_sources` URLs to produce "
            "a cited research brief."
        )

    ranked = sorted(
        sources,
        key=lambda s: float(s.get("relevance", 0.0) or 0.0),
        reverse=True,
    )
    lines = [heading, "", f"Synthesized from **{len(ranked)}** verified source(s):", ""]
    for idx, src in enumerate(ranked, start=1):
        title = str(src.get("title") or src.get("url"))
        url = str(src.get("url") or "")
        snippet = str(src.get("snippet") or "").strip()
        if snippet:
            short = snippet[:260].rstrip() + ("…" if len(snippet) > 260 else "")
            lines.append(f"{idx}. **{title}** ([source]({url})) — {short}")
        else:
            lines.append(f"{idx}. **{title}** ([source]({url}))")
    return "\n".join(lines)


class CleanupPlanTaskExecutor:
    task_type = "action.cleanup-plan@1"

    async def run(
        self,
        context: TaskContext,
        payload: dict[str, JsonValue],
        checkpoint: TaskCheckpoint | None,
    ) -> TaskResult:
        del context, checkpoint
        plan: dict[str, JsonValue] = {
            "plan_id": "00000000-0000-4000-8000-000000000001",
            "plan_hash": "sha256:placeholder",
            "item_count": 0,
            "warnings": [],
        }
        return TaskResult(outputs={"plan": plan})


class CleanupExecuteTaskExecutor:
    task_type = "action.cleanup-execute@1"

    async def run(
        self,
        context: TaskContext,
        payload: dict[str, JsonValue],
        checkpoint: TaskCheckpoint | None,
    ) -> TaskResult:
        del context, checkpoint, payload
        return TaskResult(outputs={"result": {"status": "dry_run", "items_processed": 0}})
