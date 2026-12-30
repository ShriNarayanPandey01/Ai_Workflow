<div align="center">

# AI Workflow

**A glass-box agentic workflow platform — build, visualize, pause, steer, and extend multi-step AI pipelines on a node graph.**

![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)
![Frontend: React 19 + TypeScript](https://img.shields.io/badge/Frontend-React%2019%20%7C%20TypeScript-61dafb.svg)
![Control Plane: Java 21 + Spring Boot](https://img.shields.io/badge/Control%20Plane-Java%2021%20%7C%20Spring%20Boot%203.4-6db33f.svg)
![Execution Engine: Python 3.12](https://img.shields.io/badge/Execution%20Engine-Python%203.12%20%7C%20FastAPI-3776ab.svg)
![Infra: Postgres + RabbitMQ + MinIO](https://img.shields.io/badge/Infra-Postgres%2016%20%7C%20RabbitMQ%20%7C%20MinIO-336791.svg)

<br />

<img src="docs/media/demo-preview.gif" alt="AI Workflow interactive preview — building a DAG, pausing at a Live AI Gate, regenerating v2, and inspecting the finished run" width="900" />

</div>

---

## Watch the Demos & Walkthroughs

Two narrated 1080p walkthrough videos cover the full product from both a user and reviewer perspective. Click either thumbnail to open the video:

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="AI_Workflow_Walkthrough.mp4">
        <img src="docs/media/thumb-full-walkthrough.jpg" alt="Full UI & Backend Reviewer Walkthrough (12:28)" width="100%" />
      </a>
      <br />
      <strong>1. Full UI & Backend Walkthrough</strong> &nbsp;<code>12:28 · 1080p · 28.5 MB</code><br />
      A 14-chapter deep dive covering every UI screen, Live AI Gate messaging flow, Control Plane / Execution Engine internals, contracts, and the 7 architectural invariants.
    </td>
    <td width="50%" valign="top">
      <a href="AI_Workflow_Detailed_Slow_Walkthrough.mp4">
        <img src="docs/media/thumb-slow-walkthrough.jpg" alt="Detailed Step-by-Step Guide — Blank-Canvas Build & Run (7:34)" width="100%" />
      </a>
      <br />
      <strong>2. Detailed Step-by-Step Guide</strong> &nbsp;<code>7:34 · 1080p · 27.3 MB</code><br />
      A hands-on, 8-step walkthrough building a multi-step workflow from a totally blank canvas — node placement, connecting handles, Tidy auto-layout, binding configuration, Live AI Gate review, and running end to end.
    </td>
  </tr>
</table>

> **Note on video playback on GitHub:** GitHub sanitizes relative `<video>` tags in Markdown READMEs and the `.mp4` files are currently kept untracked locally (~56 MB combined for both videos) to keep the repository lightweight. Locally, clicking the thumbnails above opens the `.mp4` files directly. For inline playback on GitHub.com, drag and drop each `.mp4` into the GitHub README editor to replace the links with GitHub user-attachment URLs, or upload them to a [GitHub Release](../../releases) and point the links there.

---

## Why AI Workflow?

Most agentic tools hide intermediate steps behind a single chat box — when something goes wrong, you have to guess which step failed and start over. **AI Workflow** turns multi-step AI pipelines into transparent, controllable graphs:

- **Visual DAG Builder + Build with AI** — drag, drop, connect, and auto-layout steps in `React Flow`, start from **7 built-in templates**, or describe a workflow in plain English and let the AI generator produce a validated graph (with automatic self-healing repair retries).
- **Live AI Gates (Mid-Flight Control)** — set a sticky **Pause after this AI step** toggle before running or click **Hold** on a running AI node (`chat-model`, `agent`, `image-generate`). Only that branch pauses when it finishes while parallel branches keep running. Inspect rich output, edit manually, **regenerate with feedback** (`v1` → `v2` → …), compare diffs, and approve downstream release.
- **Easy Multi-Input Wiring** — row-based dropdown binding mappers with sample previews and `"From last run"` tags. Connecting 2+ upstream sources triggers conflict warnings with 1-click **Insert Merge Step** or **Combine via Prompt** helpers.
- **Simple | Pro Mode** — defaults to **Simple** mode (clean forms, hidden UUIDs/JSON plumbing, rich Markdown/image previews). Flip to **Pro** in the header for raw JSON, schema drawers, Publish/Validate actions, and revision controls.
- **Unified "Needs My Attention" Inbox** — single `/approvals` view combining paused Live AI Gates and `human.approval` / `human.review` tasks, with optional SSRF-safe Slack, Discord, or Telegram alerts.
- **Custom Connectors & Marketplace** — define declarative, schema-validated HTTPS connectors (zero arbitrary code execution) with `PRIVATE`, `WORKSPACE`, or `PUBLIC_CATALOG` visibility, plus starter blueprints for Slack/Discord, Telegram, Notion, GitHub, and Airtable.
- **Portable Workflow Packs & Saved Blocks** — export/import `.aiw-pack.json` files with `credential_refs`, `resource_refs`, and tenant/workflow IDs automatically stripped, and save reusable subgraphs to your palette.
- **Durable Research, RAG & Tasks** — SSRF-safe web research (`research.deep-research@1`), document ingestion into PostgreSQL + `pgvector` (`rag.retrieve@1`), fan-out/collect loops, Quartz cron schedules, and signed webhook triggers (`/hooks/v1/{publicId}/{secret}`).

---

## Architecture

```mermaid
flowchart LR
    Browser["Web UI (React / Vite :5173)"] -->|"REST + SSE (/api/v1/**)"| CP["Control Plane (Spring Boot :8080)"]
    Hooks["External Webhooks (/hooks/v1/**)"] --> CP
    CP -->|"public.* (Flyway V1-V11)"| PG[("PostgreSQL 16 + pgvector :5432")]
    CP -->|"Presigned S3"| MinIO[("MinIO Object Storage :9000")]
    CP <-->|"Outbox / Events (RabbitMQ :5672)"| MQ[["RabbitMQ Topic Exchanges"]]
    CP -->|"Internal HTTP (AI generate)"| EEAPI["Execution API (FastAPI :8088)"]
    MQ --> EEW["Execution Worker (Python)"]
    MQ --> TW["Task Worker (Python)"]
    MQ --> RAGW["RAG Ingestion Worker (Python)"]
    EEW -->|"ee.* (SQL 001-008)"| PG
    TW -->|"ee.*"| PG
    RAGW -->|"rag.* (SQL 001)"| PG
    EEW -->|"Internal Credential Resolve"| CP
    RAGAPI["RAG API (FastAPI :8089)"] --> PG
```

### Core Architectural Invariants
1. **Single public backend** — only `control-plane` (`:8080`) faces browsers and webhooks; `execution-api` and `rag-api` are internal.
2. **Contract-first schemas** — `contracts/` holds canonical Draft 2020-12 JSON Schemas validated by both Java and Python.
3. **Strict database schema ownership** — `public.*` (Control Plane), `ee.*` (Execution Engine), `rag.*` (RAG Service). No cross-schema writes.
4. **Secrets-by-reference** — credentials are AES-GCM encrypted in Control Plane; graphs and exported packs carry UUID references only.
5. **At-least-once messaging with outbox/inbox idempotency** — transactional outbox publishing and inbox deduplication on RabbitMQ.
6. **AST-only conditions / zero arbitrary `eval`/`exec`** — conditions/loops evaluate structured JSON ASTs; custom connectors compile to hardened HTTP nodes (`SafeHttpClient`).
7. **Dual validation** — instant local checks in the browser plus authoritative schema and semantic validation on both backend services.

### Repository Layout

```text
Ai_Workflow/
├── apps/web/                   # React 19 + TypeScript + Vite + Tailwind + React Flow UI
├── contracts/                  # Shared JSON Schemas, 20 node manifests, model provider registry
├── docs/media/                 # README preview GIF & video thumbnails
├── postman/                    # Postman collection for manual API inspection
├── scripts/                    # Helper scripts
├── services/
│   ├── control-plane/          # Java 21 / Spring Boot 3.4.5 API, auth, outbox, Flyway V1–V11
│   ├── execution-engine/       # Python 3.12+ DAG runtime, Live AI Gates, workers, FastAPI
│   └── rag/                    # Python 3.12+ ingestion worker & RAG API (pgvector)
├── REVIEWER_GUIDE.md           # Deep onboarding guide, REST API reference & FAQ
└── docker-compose.yml          # Full-stack local orchestration
```

---

## Quick Start

### Option A — Full Stack with Docker Compose (Recommended)

**Prerequisites:** Docker Desktop (with Docker Compose v2).

#### 1. Run immediately with zero API keys (offline fake-AI mode)

```bash
# macOS / Linux (bash)
AIW_FAKE_LLM=true AIW_FAKE_IMAGE=true AIW_FAKE_EMBEDDINGS=true docker compose up --build
```

```powershell
# Windows (PowerShell)
$env:AIW_FAKE_LLM="true"; $env:AIW_FAKE_IMAGE="true"; $env:AIW_FAKE_EMBEDDINGS="true"
docker compose up --build
```

Every template, Live AI Gate, and **Build with AI** workflow runs deterministically with zero external API keys.

#### 2. Or connect real AI providers

Create or edit `.env` in the repo root with one or more provider keys (`OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `META_API_KEY`, `ZENMUX_API_KEY`, or `AIW_DEEPSEEK_API_KEY`), leave `AIW_FAKE_*` as `false`, and run:

```bash
docker compose up --build
```

#### 3. Open the app

- **Web UI:** http://localhost:5173 (register an account → personal workspace is created automatically)
- **Control Plane Health:** http://localhost:8080/actuator/health
- **Execution API Readiness:** http://localhost:8088/actuator/health/readiness
- **RAG API Readiness:** http://localhost:8089/actuator/health/readiness
- **RabbitMQ Management:** http://localhost:15672 (`aiw` / `aiw`)
- **MinIO Console:** http://localhost:9001 (`aiw` / `aiwsecret`)

Database migrations run automatically on startup (Flyway `V1`–`V11`, `ee` SQL `001`–`008`, `rag` SQL `001`).

### Option B — Hybrid Local Dev (Hot Reload)

Start backing infrastructure only:

```bash
docker compose up -d postgres rabbitmq minio minio-init
```

Then run each service in its own terminal:

```bash
# 1. Control Plane (:8080)
cd services/control-plane && ./mvnw spring-boot:run        # Windows: .\mvnw.cmd spring-boot:run

# 2. Execution Worker
cd services/execution-engine && uv run python -m ai_workflow.worker.execution_worker

# 3. Task Worker
cd services/execution-engine && uv run python -m ai_workflow.worker.task_worker

# 4. Execution API (:8088)
cd services/execution-engine && uv run uvicorn ai_workflow.api.app:create_app --factory --port 8088

# 5. Web UI (:5173 — proxies /api and /hooks to :8080)
cd apps/web && npm install && npm run dev
```

---

## Services & Ports

| Service | Host Port | Purpose |
| :--- | :---: | :--- |
| `web` | `5173` | React SPA (Nginx in Docker proxies `/api/` with SSE buffering off and `/hooks/` to `control-plane`) |
| `control-plane` | `8080` | Single public Spring Boot API (`/api/v1/**`, `/hooks/v1/**`, `/actuator/health`) |
| `execution-api` | `8088` | Internal FastAPI service (AI workflow generation & readiness) |
| `rag-api` | `8089` | Internal FastAPI RAG service (readiness) |
| `postgres` | `5432` | PostgreSQL 16 + `pgvector` (`aiw` / `aiw` / db `aiw`) |
| `rabbitmq` | `5672` / `15672` | AMQP topic exchanges & management console |
| `minio` | `9000` / `9001` | S3-compatible object storage for documents & artifacts (bucket `aiw`) |

---

## Built-in Node Catalog (20 Manifests)

| Category | Node Types | Notes |
| :--- | :--- | :--- |
| `trigger` / `data` | `data.input@1`, `data.output@1` | Workflow entry & exit payloads |
| `ai` | `ai.prompt-template@1`, `ai.chat-model@1`, `ai.agent@1`, `ai.image-generate@1` | `chat-model`, `agent`, `image-generate` support **Live AI Gates** |
| `control` | `control.condition@1`, `control.loop@1`, `control.for-each@1`, `control.collect@1`, `control.merge@1` | AST-only expressions, bounded loops, parallel batching |
| `human` | `human.approval@1`, `human.review@1` | Unified in `/approvals` inbox |
| `rag` | `rag.retrieve@1` | Vector similarity search over ingested datasets |
| `research` | `research.deep-research@1` | SSRF-safe HTTP fetcher & Markdown brief synthesizer |
| `action` | `action.http-request@1` | Also backs declarative **custom HTTP connectors** |
| `action` / `market` | `action.cleanup-plan@1`, `action.cleanup-execute@1`, `market.momentum-screen@1`, `market.price-history@1` | Experimental stubs (toggle **Show experimental** in palette) |

---

## Key Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `AIW_FAKE_LLM`, `AIW_FAKE_IMAGE`, `AIW_FAKE_EMBEDDINGS` | `false` | Offline deterministic mock AI responses |
| `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `ANTHROPIC_API_KEY`, `META_API_KEY`, `ZENMUX_API_KEY`, `AIW_DEEPSEEK_API_KEY` | empty | Model provider credentials |
| `AIW_CHAT_PROVIDER` / `AIW_CHAT_MODEL` | `meta` / `muse-ember-1.1` | Default chat routing |
| `AIW_IMAGE_PROVIDER` / `AIW_IMAGE_MODEL` | `meta` / `muse-image-2.0` | Default image generation routing |
| `AIW_EMBEDDING_PROVIDER` / `AIW_EMBEDDING_MODEL` | `gemini` / `gemini-embedding-001` | Default embedding model |
| `AIW_JWT_SECRET`, `AIW_SERVICE_JWT_SECRET`, `AIW_CREDENTIAL_KEK`, `AIW_REFRESH_HASH_SECRET` | dev-only defaults | **Replace in production** (`>= 32` bytes for secrets/KEK) |
| `AIW_INTERNAL_AUTH_TOKEN` | dev-only default | Shared bearer token between `control-plane` and `execution-api` |
| `AIW_NOTIFICATIONS_WEBHOOK_URL` | empty | Optional Slack/Discord webhook for Approvals & Live AI Gates |
| `AIW_NOTIFICATIONS_TELEGRAM_BOT_TOKEN`, `AIW_NOTIFICATIONS_TELEGRAM_CHAT_ID` | empty | Optional Telegram alerts |
| `AIW_NOTIFICATIONS_PUBLIC_APP_URL` | `http://localhost:5173` | Base URL for deep links in notifications |

> See [REVIEWER_GUIDE.md](REVIEWER_GUIDE.md#6-key-environment-variables) for the complete list including storage and contracts paths.

---

## Running Automated Tests

```bash
# Frontend unit & component tests (24 files / 65 tests) + production build
cd apps/web
npm test -- --run
npm run build

# Control Plane unit tests (Maven)
cd services/control-plane
./mvnw -o -B test          # Windows: .\mvnw.cmd -o -B test

# Execution Engine targeted unit tests (no Docker required)
cd services/execution-engine
uv run pytest -m "not integration" \
  tests/runtime/test_bindings.py \
  tests/runtime/test_deep_research.py \
  tests/runtime/test_node_gate.py \
  tests/runtime/test_provider_registry.py \
  tests/api/test_workflow_generate.py
```

---

## Further Reading

- **[REVIEWER_GUIDE.md](REVIEWER_GUIDE.md)** — Full step-by-step UI walkthrough, Live AI Gate sequence diagram, RabbitMQ topology, complete REST API reference, Flyway/SQL migration table, and troubleshooting FAQ.

## License

Licensed under the [MIT License](LICENSE).
