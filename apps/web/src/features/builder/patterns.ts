import type { WorkflowEdge, WorkflowNode } from "@/api/types"

export type PatternId =
  | "ai-review"
  | "approval-loop"
  | "parallel-batch"
  | "branch-router"
  | "notify-slack-discord"
  | "notify-telegram"
  | "export-notion"
  | "export-drive-email"

export type PatternBlock = {
  id: PatternId
  name: string
  description: string
  nodeCount: number
  connectHint: string
  instantiate: (origin: { x: number; y: number }) => {
    nodes: WorkflowNode[]
    edges: WorkflowEdge[]
    entryNodeId: string
  }
}

const makeId = () => crypto.randomUUID()

const mkNode = (
  id: string,
  type: string,
  x: number,
  y: number,
  label: string,
  config: WorkflowNode["config"] = {},
): WorkflowNode => ({
  id,
  type,
  position: { x, y },
  config,
  metadata: { label },
  credential_refs: {},
  resource_refs: {},
})

const mkEdge = (
  source: string,
  sourcePort: string,
  target: string,
  targetPort: string,
  label?: string,
): WorkflowEdge => ({
  id: makeId(),
  source_node_id: source,
  source_port: sourcePort,
  target_node_id: target,
  target_port: targetPort,
  ...(label ? { label } : {}),
})

export const PATTERN_BLOCKS: PatternBlock[] = [
  {
    id: "ai-review",
    name: "AI + Review",
    description: "Prompt Template → Chat Model → Human Review.",
    nodeCount: 3,
    connectHint: "Connect an upstream node to 'Draft Prompt.variables'.",
    instantiate: ({ x, y }) => {
      const nPrompt = makeId()
      const nChat = makeId()
      const nReview = makeId()
      return {
        entryNodeId: nPrompt,
        nodes: [
          mkNode(nPrompt, "ai.prompt-template@1", x, y, "Draft Prompt", {
            template: "Summarize: {{topic}}",
            required_variables: ["topic"],
          }),
          mkNode(nChat, "ai.chat-model@1", x + 260, y, "AI Writer", {
            model: "muse-ember-1.1",
            max_output_tokens: 4096,
            timeout_seconds: 120,
          }),
          mkNode(nReview, "human.review@1", x + 520, y, "Review Draft", {
            title: "Review AI draft",
            allowed_response_schema: {
              type: "object",
              required: ["text"],
              properties: { text: { type: "string" } },
            },
          }),
        ],
        edges: [
          mkEdge(nPrompt, "text", nChat, "prompt"),
          mkEdge(nChat, "response", nReview, "value"),
        ],
      }
    },
  },
  {
    id: "approval-loop",
    name: "Approval Loop",
    description: "Bounded Loop with Prompt → Chat Model → Review feedback cycle.",
    nodeCount: 4,
    connectHint: "Connect input to 'Approval Loop.iteration' and wire 'done' onward.",
    instantiate: ({ x, y }) => {
      const nLoop = makeId()
      const nPrompt = makeId()
      const nChat = makeId()
      const nReview = makeId()
      return {
        entryNodeId: nLoop,
        nodes: [
          mkNode(nLoop, "control.loop@1", x, y + 120, "Approval Loop", {
            max_iterations: 5,
            on_limit: "done",
            exit_condition: {
              op: "eq",
              left: { kind: "path", value: "/loop/approved" },
              right: { kind: "literal", value: true },
            },
          }),
          mkNode(nPrompt, "ai.prompt-template@1", x + 260, y, "Draft Prompt", {
            template: "{{prompt}}",
            required_variables: ["prompt"],
          }),
          mkNode(nChat, "ai.chat-model@1", x + 520, y, "AI Generator", {
            model: "muse-ember-1.1",
            max_output_tokens: 4096,
            timeout_seconds: 120,
          }),
          mkNode(nReview, "human.review@1", x + 780, y, "Approve or Revise", {
            title: "Approve output?",
            instructions: "Set approved=true to exit, or approved=false to loop again.",
            allowed_response_schema: {
              type: "object",
              required: ["prompt", "approved"],
              properties: {
                prompt: { type: "string" },
                approved: { type: "boolean" },
                feedback: { type: "string" },
              },
            },
          }),
        ],
        edges: [
          mkEdge(nLoop, "body", nPrompt, "variables"),
          mkEdge(nPrompt, "text", nChat, "prompt"),
          mkEdge(nChat, "response", nReview, "value"),
          mkEdge(nReview, "value", nLoop, "iteration", "continue"),
        ],
      }
    },
  },
  {
    id: "parallel-batch",
    name: "Parallel Batch",
    description: "For Each fan-out → per-item step → Collect results.",
    nodeCount: 3,
    connectHint: "Connect an array source to 'Batch Fan-Out.items'.",
    instantiate: ({ x, y }) => {
      const nFe = makeId()
      const nItem = makeId()
      const nCol = makeId()
      return {
        entryNodeId: nFe,
        nodes: [
          mkNode(nFe, "control.for-each@1", x, y + 80, "Batch Fan-Out", {
            max_items: 10,
            concurrency: 2,
            item_timeout_seconds: 60,
            ordering: "preserve_input",
            failure_policy: "continue",
          }),
          mkNode(nItem, "ai.prompt-template@1", x + 260, y, "Process Item", {
            template: "Processed: {{item}}",
            required_variables: ["item"],
          }),
          mkNode(nCol, "control.collect@1", x + 260, y + 160, "Collect Results", {
            ordering: "preserve_input",
            artifact_threshold_bytes: 1_048_576,
          }),
        ],
        edges: [
          mkEdge(nFe, "item", nItem, "variables"),
          mkEdge(nFe, "done", nCol, "items"),
        ],
      }
    },
  },
  {
    id: "branch-router",
    name: "Branch Router",
    description: "Condition split with pre-labeled True and False outputs.",
    nodeCount: 3,
    connectHint: "Connect an upstream node to 'Check Rule.value' and edit the rule.",
    instantiate: ({ x, y }) => {
      const nCond = makeId()
      const nTrue = makeId()
      const nFalse = makeId()
      return {
        entryNodeId: nCond,
        nodes: [
          mkNode(nCond, "control.condition@1", x, y + 90, "Check Rule", {
            condition: {
              op: "eq",
              left: { kind: "path", value: "/approved" },
              right: { kind: "literal", value: true },
            },
          }),
          mkNode(nTrue, "ai.prompt-template@1", x + 280, y, "True Branch", {
            template: "Approved: {{topic}}",
            required_variables: ["topic"],
          }),
          mkNode(nFalse, "data.output@1", x + 280, y + 180, "False Output"),
        ],
        edges: [
          mkEdge(nCond, "true", nTrue, "variables"),
          mkEdge(nCond, "false", nFalse, "value"),
        ],
      }
    },
  },
  {
    id: "notify-slack-discord",
    name: "Slack / Discord Alert",
    description: "POST a message to your Slack or Discord incoming webhook (SSRF-guarded).",
    nodeCount: 1,
    connectHint: "Replace the webhook URL and connect upstream text to 'body'.",
    instantiate: ({ x, y }) => {
      const nHttp = makeId()
      return {
        entryNodeId: nHttp,
        nodes: [
          mkNode(nHttp, "action.http-request@1", x, y, "Slack / Discord Webhook", {
            method: "POST",
            url_template: "https://hooks.slack.com/services/REPLACE/ME/HERE",
            timeout_seconds: 15,
            max_response_bytes: 65536,
            max_redirects: 0,
          }),
        ],
        edges: [],
      }
    },
  },
  {
    id: "notify-telegram",
    name: "Telegram Message",
    description: "Send workflow output or alerts to Telegram using the Bot API.",
    nodeCount: 1,
    connectHint: "Store your bot token in Credentials and pass { chat_id, text } to 'body'.",
    instantiate: ({ x, y }) => {
      const nHttp = makeId()
      return {
        entryNodeId: nHttp,
        nodes: [
          mkNode(nHttp, "action.http-request@1", x, y, "Telegram SendMessage", {
            method: "POST",
            url_template: "https://api.telegram.org/bot{{bot_token}}/sendMessage",
            timeout_seconds: 15,
            max_response_bytes: 65536,
            max_redirects: 0,
          }),
        ],
        edges: [],
      }
    },
  },
  {
    id: "export-notion",
    name: "Notion Page Export",
    description: "Create a Notion page from your AI script or research brief via REST API.",
    nodeCount: 1,
    connectHint: "Attach a Notion Bearer token in 'header_auth' and map your page JSON to 'body'.",
    instantiate: ({ x, y }) => {
      const nHttp = makeId()
      return {
        entryNodeId: nHttp,
        nodes: [
          mkNode(nHttp, "action.http-request@1", x, y, "Export to Notion", {
            method: "POST",
            url_template: "https://api.notion.com/v1/pages",
            header_allowlist: ["Authorization", "Notion-Version", "Content-Type"],
            timeout_seconds: 30,
            max_response_bytes: 1048576,
            max_redirects: 2,
          }),
        ],
        edges: [],
      }
    },
  },
  {
    id: "export-drive-email",
    name: "Drive / Docs / Email Bridge",
    description: "Send scripts or daily briefs to a Google Apps Script, Zapier, or Make webhook.",
    nodeCount: 1,
    connectHint: "Paste your HTTPS bridge URL (Gmail, Drive, or Docs) and connect output to 'body'.",
    instantiate: ({ x, y }) => {
      const nHttp = makeId()
      return {
        entryNodeId: nHttp,
        nodes: [
          mkNode(nHttp, "action.http-request@1", x, y, "Export to Drive / Email", {
            method: "POST",
            url_template: "https://script.google.com/macros/s/REPLACE/exec",
            timeout_seconds: 30,
            max_response_bytes: 1048576,
            max_redirects: 3,
          }),
        ],
        edges: [],
      }
    },
  },
]
