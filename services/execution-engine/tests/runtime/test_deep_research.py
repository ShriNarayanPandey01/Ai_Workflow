from __future__ import annotations

from uuid import uuid4

import httpx
import pytest
import respx

from ai_workflow.tasks.base import TaskCheckpoint, TaskContext
from ai_workflow.tasks.research import DeepResearchTaskExecutor, extract_readable_text


def _ctx() -> TaskContext:
    return TaskContext(
        run_id=uuid4(),
        workspace_id=uuid4(),
        project_id=uuid4(),
        workflow_version_id=None,
        node_id=uuid4(),
        task_id=uuid4(),
        attempt=1,
    )


def test_extract_readable_text_strips_scripts_and_styles() -> None:
    html = (
        "<html><head><title>AI Agents Guide</title>"
        "<script>alert(1)</script><style>body{color:red}</style></head>"
        "<body><h1>Hello</h1><p>Durable workflows beat blind chat.</p></body></html>"
    )
    title, snippet = extract_readable_text(html)
    assert title == "AI Agents Guide"
    assert "alert(1)" not in snippet
    assert "Durable workflows beat blind chat." in snippet


@pytest.mark.asyncio
async def test_deep_research_fetches_sources_blocks_ssrf_and_resumes_checkpoint(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def fake_validate(url: str, resolver=None) -> None:
        del resolver
        if "127.0.0.1" in url:
            from ai_workflow.security.ssrf import SsrfError

            raise SsrfError("Disallowed IP address: 127.0.0.1")

    monkeypatch.setattr("ai_workflow.tasks.research.validate_url", fake_validate)

    with respx.mock(assert_all_called=False) as mock:
        mock.get("https://example.com/article").respond(
            200,
            text=(
                "<html><title>Glass Box AI</title>"
                "<p>Glass box workflows let users inspect every step.</p></html>"
            ),
            headers={"content-type": "text/html"},
        )
        already_done = mock.get("https://example.com/cached").respond(200, text="should not fetch")

        async with httpx.AsyncClient() as client:
            executor = DeepResearchTaskExecutor(http_client=client)
            result = await executor.run(
                _ctx(),
                {
                    "request": {
                        "question": "glass box workflows",
                        "seed_sources": [
                            "https://example.com/cached",
                            "https://example.com/article",
                            "http://127.0.0.1/secret",
                        ],
                    }
                },
                checkpoint=TaskCheckpoint(
                    data={
                        "completed_items": ["https://example.com/cached"],
                        "sources": [
                            {
                                "url": "https://example.com/cached",
                                "title": "Cached Brief",
                                "snippet": "Prior checkpointed finding.",
                                "relevance": 0.5,
                            }
                        ],
                    }
                ),
            )

    assert not already_done.called
    report = result.outputs["report"]
    assert isinstance(report, dict)
    assert report["completion_reason"] == "completed"
    assert len(report["sources"]) == 2
    assert any(
        "Blocked source http://127.0.0.1/secret" in w
        for w in report["unsupported_claim_warnings"]
    )
    assert "Glass Box AI" in str(report["executive_summary"])
    assert "Cached Brief" in str(report["executive_summary"])
