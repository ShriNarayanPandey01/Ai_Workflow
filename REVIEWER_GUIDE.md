# AI Workflow Platform — Reviewer Guide

A complete onboarding guide for someone seeing this repository for the first time. It covers how to boot the app, walk through every feature in the UI, and understand the backend architecture, contracts, messaging, databases, and APIs.

---

## 1. What This Project Is (60-Second Overview)

**AI Workflow** is a **glass-box agentic workflow platform**. Unlike chat-based background agents where steps happen behind a curtain, users build, visualize, inspect, and steer multi-step AI pipelines directly on a node graph:

- **Visual DAG Builder** — drag, drop, connect, and auto-layout steps (`React Flow`), or ask **Build with AI** to generate a valid graph from plain English.
- **Live AI Gates (Mid-Flight Control)** — click **Hold** on any running AI node (or toggle **Pause after this AI step** before running) to pause *only that branch* when the AI finishes, inspect rich output (Markdown, image storyboard grid + lightbox), edit the output by hand, **regenerate with feedback**, compare version diffs, and approve to continue downstream. Independent parallel branches keep running.
- **Easy Multi-Input Wiring** — row-based dropdown binding mapper with sample previews, `"From last run"` values, conflict warnings, and 1-click **Insert Merge Step** or **Combine via Prompt** helpers.
- **Simple | Pro Mode** — normal users start in **Simple** mode (clean forms, hidden UUIDs/JSON plumbing, rich previews); developers flip to **Pro** in the header for raw JSON, schema drawers, Publish/Validate controls, and revision controls.
- **Unified "Needs My Attention" Inbox** — single view aggregating paused Live AI Gates and `human.approval` / `human.review` tasks, with optional Slack, Discord, or Telegram alerts.
- **Extensible Connectors & Marketplace** — create declarative, schema-validated custom HTTP connectors (zero arbitrary code execution), share them across a workspace or public catalog, install ready-made blueprints (Slack/Discord, Telegram, Notion, GitHub, Airtable), export/import secret-stripped workflow packs (`.aiw-pack.json`), and save reusable palette blocks.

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

---

## 2. Repository Layout

```text
Ai_Workflow/
├── apps/web/                     # React 19 + TypeScript + Vite + Tailwind + React Flow UI
│   └── src/
│       ├── api/                  # Typed API client, error handling, SSE client
│       ├── app/                  # Router and AuthProvider
│       ├── components/           # AppShell (sidebar, Simple|Pro toggle), shadcn/Radix UI
│       └── features/             # approvals, auth, builder, connectors, credentials,
│                                 # datasets, projects, runs, tasks, triggers, workflows
├── contracts/                    # Single source of truth for schemas & catalogs
│   ├── nodes/catalog/            # 20 versioned node manifests (*.json) + manifest.schema.json
│   ├── messages/                 # Envelope, commands/*.schema.json, events/*.schema.json
│   ├── providers/                # Model provider registry & optional reference pricing
│   └── workflow/                 # Workflow definition & AST condition JSON Schemas
├── services/
│   ├── control-plane/            # Java 21 / Spring Boot 3.4.5 public API, auth, outbox, DB V1-V11
│   ├── execution-engine/         # Python 3.12+ DAG runtime, workers, FastAPI, AI providers, SQL 001-008
│   └── rag/                      # Python 3.12+ document ingestion worker & RAG API, SQL 001
├── scripts/                      # Helper scripts
├── postman/                      # Postman collections (if inspecting APIs manually)
└── docker-compose.yml            # Full-stack local orchestration
```

---

## 3. Quick Start: Running the Application

### Prerequisites
- **Option A (Recommended — Full Stack in Docker):** Docker Desktop (with Docker Compose v2).
- **Option B (Local Dev):** Docker Desktop (for Postgres, RabbitMQ, MinIO), Java 21, Python 3.12+ (`uv` recommended), and Node.js 22+.

### Option A: Run Everything with Docker Compose

From the `Ai_Workflow/` directory:

1. **Choose AI mode:**
   - **No API keys needed (recommended for quick UI/flow review):** run with fake AI responses enabled:
     ```bash
     # macOS / Linux (bash)
     AIW_FAKE_LLM=true AIW_FAKE_IMAGE=true AIW_FAKE_EMBEDDINGS=true docker compose up --build
     ```
     ```powershell
     # Windows (PowerShell)
     $env:AIW_FAKE_LLM="true"; $env:AIW_FAKE_IMAGE="true"; $env:AIW_FAKE_EMBEDDINGS="true"
     docker compose up --build
     ```
   - **With real AI providers:** set one or more keys in `Ai_Workflow/.env` (for example `OPENAI_API_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `META_API_KEY`, `ZENMUX_API_KEY`, or `AIW_DEEPSEEK_API_KEY`), leave `AIW_FAKE_*` as `false`, and run `docker compose up --build`.

2. **Wait for services to become healthy**, then open **http://localhost:5173**.

> **Database migrations are automatic.**
> - `control-plane` runs Flyway migrations `V1`–`V11` automatically on `public.*`.
> - `execution-worker` / `task-worker` run `001`–`008` on `ee.*` (fresh volumes also run them via `/docker-entrypoint-initdb.d`).
> - `rag-worker` runs `001_rag.sql` on `rag.*`.

### Services & Ports

| Service | Host Port | Purpose |
| :--- | :---: | :--- |
| `web` | `5173` | React SPA served via Nginx (proxies `/api/` with SSE buffering disabled and `/hooks/` to `control-plane:8080`) |
| `control-plane` | `8080` | Single public Spring Boot backend (`/api/v1/**`, `/hooks/v1/**`, `/actuator/health`) |
| `execution-api` | `8088` | Internal FastAPI service (AI workflow generation & readiness) |
| `rag-api` | `8089` | Internal FastAPI RAG service (readiness) |
| `postgres` | `5432` | PostgreSQL 16 + `pgvector` (`aiw` / `aiw` / db `aiw`) |
| `rabbitmq` | `5672` / `15672` | AMQP broker & Management UI (`aiw` / `aiw`) |
| `minio` | `9000` / `9001` | S3-compatible object storage & Console (`aiw` / `aiwsecret`, bucket `aiw`) |

### Option B: Hybrid Local Dev (Hot Reload)

Start only the backing infra in Docker:

```bash
docker compose up -d postgres rabbitmq minio minio-init
```

Then run each app in its own terminal from `Ai_Workflow/`:

1. **Control Plane:** `cd services/control-plane && ./mvnw spring-boot:run` (Windows: `.\mvnw.cmd spring-boot:run`) — runs on `:8080`.
2. **Execution Worker:** `cd services/execution-engine && uv run python -m ai_workflow.worker.execution_worker`
3. **Task Worker:** `cd services/execution-engine && uv run python -m ai_workflow.worker.task_worker`
4. **Execution API:** `cd services/execution-engine && uv run uvicorn ai_workflow.api.app:create_app --factory --port 8088`
5. **Web UI:** `cd apps/web && npm install && npm run dev` — runs on `:5173` (Vite proxies `/api` and `/hooks` to `http://localhost:8080`).

### Quick Health Checks

- Control Plane: `http://localhost:8080/actuator/health`
- Execution API: `http://localhost:8088/actuator/health/readiness` (and `/liveness`)
- RAG API: `http://localhost:8089/actuator/health/readiness` (and `/liveness`)
- RabbitMQ Console: `http://localhost:15672` (inspect queues `aiw.execution.commands.v1`, `aiw.task.commands.v1`, `aiw.ingestion.commands.v1`, `aiw.control.events.v1`, `aiw.dead.q.v1`)

---

## 4. Hands-On UI Walkthrough

Follow this exact path to review every user-facing feature end to end.

### Step 1 — Register, Log In, and Create a Project
1. Navigate to `http://localhost:5173` → you are redirected to `/login`.
2. Click **Register**, create a user (a personal workspace is provisioned automatically), and sign in.
3. On `/projects`, click **New project** (e.g., `"Demo Studio"`).
4. Click into the project → you land on `/projects/:projectId/workflows`.

### Step 2 — Explore the Shell & Simple | Pro Toggle
- **Left sidebar** (collapsible): Projects, Workflows, Runs, Datasets, Credentials, **Connectors**, Triggers, **Approvals** (shows live combined count of pending human approvals + Live AI Gates), Tasks.
- **Top header**: Project switcher dropdown, **`Simple | Pro`** mode toggle (persisted in `localStorage` under `aiw.uiMode`, defaults to **Simple**), and user menu.
- Try toggling **Simple** ↔ **Pro** once you open a workflow to see how developer plumbing (UUIDs, Validate/Publish/Save buttons, raw JSON tabs, schema drawers) stays tucked away in Simple mode.

### Step 3 — Create a Workflow from a Template
1. On **Workflows**, click **New workflow** to open the Template Gallery.
2. There are **7 built-in templates**:
   - **Blank Workflow** — empty canvas with a central *"Describe your workflow..."* AI prompt bar.
   - **Simple AI Prompt → Review → Output** (`simple-ai-review`)
   - **Branching Router (Condition)** (`branching-condition`)
   - **Human Approval Loop** (`human-approval-loop`)
   - **Parallel Batch (For Each + Collect)** (`parallel-batch`)
   - **YouTube Video Storyboard Generator** (`youtube-storyboard`) — flagship multi-stage creative pipeline with sticky `pause_after: true` gates on creative AI steps.
   - **Daily Research Brief (Cited + AI Gate)** (`daily-research-brief`) — uses the real SSRF-safe `research.deep-research@1` task executor to fetch/extract `seed_sources`, synthesize a brief, and pause at a Live AI Gate.
3. Pick **Simple AI Prompt → Review → Output** or **YouTube Video Storyboard Generator** first to see the full graph right away.

### Step 4 — Build & Wire on the Canvas
In `/projects/:projectId/workflows/:workflowId`:
- **Left Palette (`NodePalette`):**
  - **Custom Connectors** — appears after you install/create connectors (Step 8).
  - **Saved Blocks** — appears after you save a workflow as a palette block (Step 9).
  - **Patterns (Quick Blocks)** — 8 one-click multi-node/connector snippets: `AI + Review`, `Approval Loop`, `Parallel Batch`, `Branch Router`, `Slack / Discord Alert`, `Telegram Message`, `Notion Page Export`, `Drive / Docs / Email Bridge`.
  - **Built-in Nodes** — grouped by category (`trigger`, `data`, `control`, `ai`, `rag`, `human`, `action`, `research`). Click or drag onto the canvas.
  - **Show experimental** toggle (bottom of palette) — reveals the 4 remaining stub/unwired nodes (`action.cleanup-plan@1`, `action.cleanup-execute@1`, `market.momentum-screen@1`, `market.price-history@1`).
- **Quick Connect:** drag from any port handle and drop onto **empty canvas** to open a searchable compatible-node picker that auto-creates and wires the edge.
- **Toolbar:** **Build with AI** (chat side panel that generates/edits workflows using `execution-api`), **Tidy** (cycle-safe auto-layout), **Undo / Redo**, **Pack** dropdown (**Export Pack (.json)** / **Save as Palette Block**), **Run** (plus **Save / Validate / Publish** in Pro mode).
- **Easy Multi-Input Binding (Right Inspector → Bindings tab):**
  - Row-based dropdowns grouped per target input port with friendly source labels, sample previews, and `"From last run"` tags.
  - Open object ports include **+ Add named variable**.
  - Connecting 2+ upstream nodes to a non-accumulating port triggers a warning icon on the node and edge, lists all duplicates (never hides them), and offers 1-click **Insert Merge Step** (`control.merge@1`, left-folded for 3+ inputs) or **Combine via Prompt** (`ai.prompt-template@1`).

### Step 5 — Run & Test Live AI Gates
1. Before running, select any AI node (`ai.chat-model@1`, `ai.agent@1`, or `ai.image-generate@1`) and optionally toggle **Pause after this AI step** in the Inspector (sets sticky `metadata.pause_after = true`).
2. Click **Run** in the toolbar.
   - In **Simple** mode, if the workflow defines `input_schema.properties`, a clean form renders automatically; your draft auto-saves when you start.
   - In **Pro** mode, you can switch between Form and raw JSON input.
3. While a run is active, you can also click **Hold** directly on a running AI node card on the canvas to pause it dynamically when it finishes (even if you forgot to add a `human.review` node!).
4. When an AI node hits its gate:
   - Only that node's downstream branch pauses (`waiting_reason = "NODE_GATE"`); independent parallel branches continue.
   - The **Live AI Gate drawer (`NodeGateDrawer`)** opens automatically (showing cost/duration/token badges when pricing/usage is present).
   - Inspect output via **RichOutputViewer** (safe Markdown-lite, image storyboard grid + click-to-zoom lightbox, Copy button, Raw JSON tab in Pro).
   - **Edit** the output manually, **Regenerate with feedback** (creates `v2`, `v3`, ... with `provenance: ai_regenerated`), or switch versions and inspect line diffs with **LoopDiffViewer**.
   - Click **Approve** to release the selected/edited version to downstream nodes.

### Step 6 — Full Run Inspector
Click **Full view** in the bottom Run Inspector drawer (or open `/projects/:projectId/runs/:runId`) to see:
- An interactive, read-only live React Flow graph colored by node status (`RUNNING`, `WAITING`, `SUCCEEDED`, `FAILED`), with metric badges (cost/tokens/latency).
- Per-node **Output**, **Input**, and **Diff** tabs streamed live via Server-Sent Events (SSE).
- Run-level **Pause / Unpause / Cancel** controls.

### Step 7 — Unified "Needs My Attention" Inbox
Open **Approvals** in the sidebar (`/approvals`):
- Tabs: **All**, **Live AI Gates**, **Approvals**.
- Each Live AI Gate card previews the latest output with `RichOutputViewer`, lets you click **Review & Edit** (deep-links to the run), or 1-click **Approve vN**.
- Each Human Approval card shows the request payload with **Approve** / **Reject**.

### Step 8 — Connectors & Marketplace
Open **Connectors** in the sidebar (`/projects/:projectId/connectors`):
- **Marketplace tab:** 5 starter declarative HTTP connector blueprints (**Slack / Discord Alert**, **Telegram Message**, **Notion Create Page**, **GitHub Create Issue**, **Airtable Add Record**). Click **Install to Project** to add it to your project and palette.
- **My Connectors tab:** click **Create Custom Connector** to define your own HTTPS connector (Display Name, Description, Category, HTTP Method, HTTPS URL template with `{{placeholders}}`, allowed headers, timeout, optional `http_header_auth` slot, visibility `PRIVATE | WORKSPACE | PUBLIC_CATALOG`). A **live manifest JSON preview** updates as you type.
- Back in the Workflow Builder, custom connectors appear under **Custom Connectors** in the palette and instantiate as hardened `action.http-request@1` nodes with `metadata.custom_node_type` set (no arbitrary code execution).

### Step 9 — Export/Import Workflow Packs & Saved Blocks
- **Export from Builder:** open **Pack → Export Pack (.json)** — downloads `<name>.aiw-pack.json` with `credential_refs`, `resource_refs`, and tenant/workflow IDs stripped.
- **Export / Import from Workflows list (`/projects/:projectId/workflows`):** use per-row **Export** or the top **Import Pack** button. Import validates format (`kind: "aiw-workflow-pack"`, `schema_version: "1.0"`), regenerates fresh UUIDs, remaps edges and `input_bindings`, and forces all credential/resource refs empty so secrets never leak.
- **Save as Palette Block:** in the builder, open **Pack → Save as Palette Block** to save the current graph into `localStorage` (`aiw.customBlocks`) and drag it into any other workflow.

### Step 10 — Supporting Pages
- **Credentials (`/credentials`):** Encrypted secret vault (AES-GCM envelope encryption). Workflows reference secrets by `credentialId` only.
- **Datasets (`/datasets`):** Upload documents via MinIO/S3 presigned URLs for async `rag-worker` chunking & `pgvector` embedding; query via `rag.retrieve@1`.
- **Triggers (`/triggers`):** Quartz cron schedules and public webhook triggers (`/hooks/v1/{publicId}/{secret}`).
- **Tasks (`/tasks`):** Durable task tracking and progress/item views for long-running operations like `research.deep-research@1` and `control.for-each@1`, plus artifact downloads.

---

## 5. Backend Architecture Deep Dive

### 5.1 The 7 Golden Architectural Invariants

1. **Single public backend** — only `control-plane` (`:8080`) faces the browser and external webhooks; `execution-api` and `rag-api` are internal.
2. **Contract-first schemas** — `contracts/` holds canonical JSON Schemas (Draft 2020-12) shared and validated by both Java and Python.
3. **Strict database schema ownership** — `public.*` is owned by Control Plane (Flyway), `ee.*` by Execution Engine (SQL scripts), `rag.*` by RAG Service. Services never write to another service's schema.
4. **Secrets-by-reference** — encrypted credentials live only in Control Plane. Workflow JSON and packs carry UUID references; `execution-worker` resolves secrets on demand over an authenticated internal endpoint (`/internal/v1/executions/{runId}/credentials:resolve`).
5. **At-least-once messaging with outbox/inbox idempotency** — Control Plane writes commands transactionally to an outbox table; consumers deduplicate via inbox tables.
6. **AST-only conditions / zero arbitrary `eval`/`exec`** — `control.condition@1` and `control.loop@1` evaluate structured JSON AST expressions only. Custom connectors compile declaratively to hardened HTTP nodes (`SafeHttpClient`).
7. **Dual validation** — the web UI runs fast local validation (`localValidate.ts`), while Control Plane + Execution Engine both enforce full JSON Schema and semantic graph validation.

### 5.2 Control Plane (`services/control-plane` — Java 21, Spring Boot 3.4.5)

Vertical-slice packages under `com.example.aiworkflow`:

| Package | Responsibility |
| :--- | :--- |
| `auth`, `security` | Register/login/refresh/logout, stateless JWT access tokens (10 min), HTTP-only refresh cookie (30 days), per-IP rate limiting (`Bucket4j`), audience filter, internal service JWT |
| `project` | Workspaces, projects, membership enforcement (`requireMember`) |
| `catalog` | Loads & validates `contracts/nodes/catalog/*.json` and `contracts/providers/registry.json` (`ContractsPaths`, `JsonSchemaFactoryConfig`) |
| `workflow` | Draft CRUD with optimistic concurrency (`baseRevision` → `409 Conflict`), publish immutable versions, dual validation, AI workflow generation proxy to `execution-api` |
| `execution` | Starts/cancels/pauses/unpauses runs, Live AI Gate APIs (`hold`, `approve`, `regenerate`, `versions`), SSE event streaming (`/events`), `ExecutionProjector` (projects RabbitMQ events to `public.*`), optional SSRF-safe `GateNotificationService` (Slack/Discord/Telegram) |
| `approval` | Human review/approval listing, decisions, and unified `/api/v1/approvals/gates` feed |
| `customnode` | Declarative HTTP connector CRUD, URL safety validation (blocks non-HTTP schemes, userinfo, `localhost`, `.local`, private/loopback/link-local literal IPs), real `manifest.schema.json` validation, visibility scoping (`PRIVATE`, `WORKSPACE`, `PUBLIC_CATALOG`) |
| `credential` | AES-GCM encrypted secret store (`AesGcmCrypter`) + internal resolve endpoint |
| `dataset`, `storage` | MinIO/S3 presigned upload/download intents (`AWS SDK v2`) + ingestion dispatch |
| `trigger` | Clustered Quartz JDBC scheduler (`QRTZ_*`) + unauthenticated signed webhook endpoint `/hooks/v1/{publicId}/{secret}` |
| `task` | Task progress/items read model, cancellation, artifact download presigning |
| `messaging` | RabbitMQ topology (`RabbitTopologyConfig`), transactional outbox publisher, inbox event consumer |
| `audit`, `observability`, `common`, `config` | JSONB audit trail, `correlationId` MDC logging, RFC 7807 `ProblemJson` error responses, Actuator health/Prometheus |

**Key Flyway migrations (`src/main/resources/db/migration/`):**

| Migration | Tables / Changes |
| :--- | :--- |
| `V1__identity.sql` | Users, workspaces, memberships, projects, refresh tokens |
| `V2__workflows.sql` | Workflows, mutable drafts (revisioned), immutable published versions |
| `V3__credentials.sql` | Encrypted credentials table |
| `V4__messaging.sql` | Transactional `outbox` and consumer `inbox` tables |
| `V5__executions.sql` | Runs, node executions, events log, approvals |
| `V6__triggers.sql` | Triggers + Quartz JDBC tables (`QRTZ_*`) |
| `V7__audit.sql` | Audit log (JSONB details) |
| `V8__datasets_tasks.sql` | Datasets, documents, durable tasks, task items, artifacts |
| `V9__execution_pause.sql` | Run-level pause state (`ACTIVE`, `PAUSING`, `PAUSED`, `UNPAUSING`) |
| `V10__node_gates.sql` | Node gate columns (`gate_id`, `gate_state`, `active_version`, `provenance`, `duration_ms`) + `node_execution_versions` table |
| `V11__custom_nodes.sql` | `custom_node_definitions` table + `(workspace_id, visibility)` index |

### 5.3 Execution Engine (`services/execution-engine` — Python 3.12+)

Runs in **three separate roles** from one codebase:
- **`execution-api`** (FastAPI on `:8088`): exposes health/readiness and AI workflow generation (`ai_workflow/api/routes/workflow_generate.py`).
- **`execution-worker`**: consumes `aiw.execution.commands.v1` and runs the async DAG engine (`ai_workflow/runtime/engine/`).
- **`task-worker`**: consumes `aiw.task.commands.v1` for long-running, checkpoint-resumable tasks (`ai_workflow/tasks/`).

**Key modules under `src/ai_workflow/`:**
- `runtime/engine/` — executes DAGs with concurrency limits, retries, cancellation, run-level pause/unpause, loops (`control.loop@1`), fan-out/collect (`control.for-each@1`, `control.collect@1`), and **branch-local Live AI Gates** (holds only descendants of the gated AI node while parallel branches keep running).
- `runtime/node_gate.py` — `NodeGateRegistry`, `build_feedback_inputs`, `validate_edited_output`, version recording into `ee.node_output_versions`.
- `runtime/semantics/bindings.py` — resolves `input_bindings` grouped by `(target_port, target_path)` so multiple upstream nodes can populate distinct keys on one object port cleanly without overwriting each other.
- `tasks/research.py` — `DeepResearchTaskExecutor`: SSRF-safe HTTP fetcher (validates URLs via `validate_url`), HTML text extraction, relevance scoring, checkpoint-resumable Markdown brief synthesis.
- `providers/` — multi-provider factory supporting OpenAI-compatible, Gemini native, and Anthropic native APIs plus optional fake modes (`AIW_FAKE_LLM`, `AIW_FAKE_IMAGE`, `AIW_FAKE_EMBEDDINGS`) and reference pricing metadata.
- `security/` — SSRF-safe HTTP client (`SafeHttpClient`), credential resolution client, URL validation.
- `messaging/` — `aio-pika` consumer/publisher, envelope schema validation.

**Key SQL migrations (`services/execution-engine/sql/`):**
`001_init.sql` → `002_execution_engine.sql` → `003_action_keys.sql` → `004_action_key_scope.sql` → `005_run_cancels.sql` → `006_definitions_leases_tasks.sql` → `007_run_pause_requests.sql` → `008_node_gates.sql` (`ee.node_gate_requests`, `ee.node_output_versions`).

### 5.4 RAG Service (`services/rag` — Python 3.12+)

- **`rag-worker`**: consumes `aiw.ingestion.commands.v1` (`document.ingest`, `document.delete`), downloads source documents via Control Plane internal download intent, extracts text (including PDF via `pypdf`), chunks, embeds (`pgvector`), and emits `document.ingestion` events.
- **`rag-api`** (FastAPI on `:8089`): service health/readiness.
- **SQL migration:** `services/rag/sql/001_rag.sql` (`rag.*` schema).

### 5.5 Contracts Layer (`contracts/`)

**Built-in Node Catalog (`contracts/nodes/catalog/`, 20 manifests):**

| Category | Node Types | Status |
| :--- | :--- | :--- |
| `trigger` / `data` | `data.input@1`, `data.output@1` | Active |
| `ai` | `ai.prompt-template@1`, `ai.chat-model@1`, `ai.agent@1`, `ai.image-generate@1` | Active (`chat-model`, `agent`, `image-generate` support Live AI Gates) |
| `control` | `control.condition@1`, `control.loop@1`, `control.for-each@1`, `control.collect@1`, `control.merge@1` | Active |
| `human` | `human.approval@1`, `human.review@1` | Active |
| `rag` | `rag.retrieve@1` | Active |
| `research` | `research.deep-research@1` | Active (SSRF-safe real fetcher & synthesizer) |
| `action` | `action.http-request@1` | Active (also backs custom connectors) |
| `action` / `market` | `action.cleanup-plan@1`, `action.cleanup-execute@1`, `market.momentum-screen@1`, `market.price-history@1` | Experimental stubs (hidden behind **Show experimental** toggle) |

**Message Schemas (`contracts/messages/`):**
- Commands: `execution.start`, `execution.resume`, `execution.cancel`, `execution.pause`, `execution.unpause`, `execution.node-gate-set`, `execution.node-gate-approve`, `execution.node-gate-regenerate`, `task.start`, `task.cancel`, `document.ingest`, `document.delete`.
- Events: `execution.lifecycle`, `node.lifecycle` (includes `nodeGateUpdated` and optional `duration_ms`), `task.lifecycle`, `document.ingestion`.

### 5.6 RabbitMQ Messaging Topology

| Exchange / Queue | Type / Binding | Notes |
| :--- | :--- | :--- |
| `aiw.commands.v1` | Topic exchange | All commands published by Control Plane outbox |
| `aiw.events.v1` | Topic exchange | All lifecycle events emitted by Python workers |
| `aiw.dead.v1` → `aiw.dead.q.v1` | Topic (`#`) | Dead-letter exchange & queue |
| `aiw.execution.commands.v1` | `execution.*.v1` | Consumed by `execution-worker` (note: `*` matches **one** dot-separated word, so gate commands use hyphens: `execution.node-gate-set.v1`, `execution.node-gate-approve.v1`, `execution.node-gate-regenerate.v1`) |
| `aiw.ingestion.commands.v1` | `document.*.v1` | Consumed by `rag-worker` |
| `aiw.task.commands.v1` | `task.*.v1` | Consumed by `task-worker` |
| `aiw.control.events.v1` | `#` | Consumed by `control-plane` (`ExecutionProjector`) |

**Live AI Gate Round-Trip:**

```mermaid
sequenceDiagram
    participant UI as Web UI
    participant CP as Control Plane
    participant MQ as RabbitMQ
    participant EE as Execution Worker
    UI->>CP: POST .../nodes/{nodeId}/hold {hold:true}
    CP->>MQ: execution.node-gate-set.v1 (via outbox)
    MQ->>EE: Register hold in ee.node_gate_requests
    Note over EE: AI node completes -> saves v1 in ee.node_output_versions
    EE->>MQ: node.lifecycle (nodeGateUpdated, AWAITING_GATE)
    MQ->>CP: ExecutionProjector updates public.node_executions & notifies Slack/Telegram
    CP-->>UI: SSE pushes nodeGateUpdated -> NodeGateDrawer opens
    UI->>CP: POST .../gate/regenerate {feedback}
    CP->>MQ: execution.node-gate-regenerate.v1
    EE->>EE: Re-run AI node with feedback -> saves v2
    EE->>MQ: node.lifecycle (nodeGateUpdated v2)
    CP-->>UI: SSE updates drawer to v2
    UI->>CP: POST .../gate/approve {selectedVersion:2, editedOutput?}
    CP->>MQ: execution.node-gate-approve.v1
    EE->>EE: Releases v2/edited output to downstream nodes
```

### 5.7 Complete Control Plane REST API Reference

**Public / Auth-exempt:**
- `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`
- `POST /hooks/v1/{publicId}/{secret}` (incoming workflow webhook triggers)
- `GET /actuator/health`, `GET /actuator/health/**`

**Authenticated User APIs (`Authorization: Bearer <jwt>`):**
- **Auth:** `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`
- **Catalog & Providers:** `GET /api/v1/node-catalog`, `GET /api/v1/model-providers`
- **Projects:** `GET/POST /api/v1/projects`, `GET/PATCH /api/v1/projects/{projectId}`
- **Workflows:** `GET/POST /api/v1/projects/{projectId}/workflows`, `GET .../workflows/{workflowId}`, `GET/PUT .../draft`, `POST .../validate`, `POST .../generate`, `POST .../publish`, `GET .../versions`, `GET .../versions/{version}`
- **Executions & Live AI Gates:**
  - `POST /api/v1/projects/{projectId}/workflows/{workflowId}/executions`
  - `GET /api/v1/projects/{projectId}/executions`, `GET .../executions/{runId}`
  - `POST .../cancel`, `POST .../pause`, `POST .../unpause`
  - `POST .../nodes/{nodeId}/hold`, `POST .../nodes/{nodeId}/gate/approve`, `POST .../nodes/{nodeId}/gate/regenerate`, `GET .../nodes/{nodeId}/versions`
  - `GET .../executions/{runId}/events` (`text/event-stream` SSE)
- **Approvals & Unified Inbox:** `GET /api/v1/approvals`, `GET /api/v1/approvals/gates`, `POST /api/v1/projects/{projectId}/executions/{runId}/approvals/{approvalId}/decision`
- **Custom Connectors:** `GET/POST /api/v1/projects/{projectId}/custom-nodes`, `PATCH .../{customNodeId}/visibility`, `DELETE .../{customNodeId}`
- **Credentials:** `GET/POST /api/v1/projects/{projectId}/credentials`, `PUT/DELETE .../{credentialId}`
- **Datasets & Documents:** `GET/POST /api/v1/projects/{projectId}/datasets`, `POST .../{datasetId}/documents/uploads`, `GET/POST .../{datasetId}/documents`, `DELETE .../{datasetId}/documents/{documentId}`
- **Triggers:** `GET/POST /api/v1/projects/{projectId}/workflows/{workflowId}/triggers`, `PATCH/DELETE .../{triggerId}`
- **Tasks & Artifacts:** `GET .../executions/{runId}/tasks`, `GET .../tasks/{taskId}`, `GET .../tasks/{taskId}/items`, `POST .../tasks/{taskId}/cancel`, `GET .../artifacts/{artifactId}/download`

**Internal Service Endpoints (service JWT only):**
- `POST /internal/v1/executions/{runId}/credentials:resolve`
- `POST /internal/v1/documents/{documentId}/download-intent`

---

## 6. Key Environment Variables

| Variable | Default | Used By | Purpose |
| :--- | :--- | :--- | :--- |
| `AIW_FAKE_LLM` / `AIW_FAKE_IMAGE` / `AIW_FAKE_EMBEDDINGS` | `false` | `execution-*`, `rag-worker` | Deterministic offline responses (zero API keys needed) |
| `META_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `ANTHROPIC_API_KEY`, `ZENMUX_API_KEY`, `AIW_DEEPSEEK_API_KEY` | empty | `execution-*`, `rag-worker` | Provider credentials |
| `AIW_CHAT_PROVIDER` / `AIW_CHAT_MODEL` | `meta` / `muse-ember-1.1` | `execution-*` | Default chat provider & model |
| `AIW_IMAGE_PROVIDER` / `AIW_IMAGE_MODEL` | `meta` / `muse-image-2.0` | `execution-*` | Default image provider & model |
| `AIW_EMBEDDING_PROVIDER` / `AIW_EMBEDDING_MODEL` | `gemini` / `gemini-embedding-001` | `execution-*`, `rag-worker` | Default embedding model |
| `AIW_JWT_SECRET`, `AIW_SERVICE_JWT_SECRET`, `AIW_CREDENTIAL_KEK`, `AIW_REFRESH_HASH_SECRET` | dev-only defaults | `control-plane` | Replace in production (`>=32` bytes for secrets/KEK) |
| `AIW_CONTRACTS_ROOT` | `/contracts` (Docker), `../../contracts` (local) | all services | Path to shared JSON Schemas & node catalog |
| `AIW_EXECUTION_API_URL` | `http://execution-api:8080` (Docker), `http://localhost:8088` (local) | `control-plane` | Used for **Build with AI** graph generation |
| `AIW_S3_ENDPOINT`, `AIW_S3_BUCKET`, `AIW_S3_ACCESS_KEY`, `AIW_S3_SECRET_KEY` | MinIO defaults | `control-plane` | Presigned document/artifact storage |
| `aiw.notifications.webhook-url` | empty | `control-plane` | Optional Slack/Discord alert webhook for Approvals & Live AI Gates (Spring env: `AIW_NOTIFICATIONS_WEBHOOK_URL`) |
| `aiw.notifications.telegram-bot-token` / `telegram-chat-id` | empty | `control-plane` | Optional Telegram Bot alerts (Spring env: `AIW_NOTIFICATIONS_TELEGRAM_BOT_TOKEN` / `AIW_NOTIFICATIONS_TELEGRAM_CHAT_ID`) |
| `aiw.notifications.public-app-url` | `http://localhost:5173` | `control-plane` | Base URL used in notification deep links |

---

## 7. Running Automated Tests

```bash
# Web unit tests (24 files / 65 tests) & production build
cd apps/web
npm test -- --run
npm run build

# Control Plane unit tests (59 tests; 3 Docker Testcontainers ITs skip when Docker is unavailable)
cd services/control-plane
./mvnw -o -B test       # Windows PowerShell: .\mvnw.cmd -o -B test

# Execution Engine targeted unit tests (no Docker needed)
cd services/execution-engine
uv run pytest -m "not integration" tests/runtime/test_bindings.py tests/runtime/test_deep_research.py tests/runtime/test_node_gate.py tests/runtime/test_provider_registry.py tests/api/test_workflow_generate.py
```

**Known pre-existing test caveats:**
- `tests/api/test_app_registry.py::test_app_lifespan_builds_registry` currently expects `18` catalog manifests while `contracts/nodes/catalog/` contains `20`.
- `tests/runtime/test_agent_runtime.py::test_agent_tool_require_approval_interrupts_and_resumes` has a pre-existing mismatch expecting completion instead of waiting.
- Running `vitest` inside restricted Windows sandboxes may log a harmless `EPERM` probing a parent `package.json` outside the workspace even when every suite passes.

---

## 8. Troubleshooting & Reviewer FAQ

- **"I don't have any LLM API keys."** Start Compose with `AIW_FAKE_LLM=true AIW_FAKE_IMAGE=true AIW_FAKE_EMBEDDINGS=true`. Every workflow template, Live AI Gate, and **Build with AI** flow works offline.
- **"Why did my custom connector URL get rejected?"** Both `CustomNodeService` (at authoring time) and `SafeHttpClient` (at runtime) block `file://`, embedded userinfo (`user:pass@`), `localhost`, `.local`, loopback (`127.0.0.1`, `::1`), link-local (`169.254.169.254`), and RFC1918 private IPs to prevent SSRF. Use public HTTPS URLs (e.g., `https://api.notion.com/v1/pages`).
- **"Where is arbitrary Python/JS custom node code execution?"** Intentionally out of scope in the current milestone. Tier 1 (portable workflow packs + local blocks) and Tier 2 (declarative HTTP connectors validated against `manifest.schema.json`) are implemented safely with zero `eval`/`exec`. Tier 3 (sandboxed Wasm/microVM execution) is planned as a separate future phase.
- **"Why are 4 nodes hidden in the palette?"** `action.cleanup-plan@1`, `action.cleanup-execute@1`, `market.momentum-screen@1`, and `market.price-history@1` are still stub executors. Click **Show experimental** at the bottom of the palette to inspect them.
- **"SSE live updates seem delayed or buffered."** In Docker, Nginx explicitly sets `proxy_buffering off;` and `proxy_read_timeout 1h;` on `/api/` (`apps/web/nginx.conf`). If running behind another reverse proxy, mirror those settings.
- **"Docker `control-plane` restarts once on first boot."** Postgres/RabbitMQ healthchecks usually prevent this, but if `minio-init` finishes late, run `docker compose up -d` once more after healthy status.
