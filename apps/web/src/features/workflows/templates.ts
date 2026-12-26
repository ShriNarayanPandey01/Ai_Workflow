import type { ExecutionPolicy, WorkflowDefinition, WorkflowEdge, WorkflowNode } from "@/api/types"

export type WorkflowTemplateId =
  | "blank"
  | "simple-ai-review"
  | "branching-condition"
  | "human-approval-loop"
  | "parallel-batch"
  | "youtube-storyboard"
  | "daily-research-brief"

export type WorkflowTemplate = {
  id: WorkflowTemplateId
  name: string
  description: string
  difficulty: "Starter" | "Intermediate" | "Advanced"
  nodeCount: number
  tags: string[]
  build: (workflowId: string, workflowName: string) => WorkflowDefinition | null
}

const DEFAULT_POLICY: ExecutionPolicy = {
  timeout_seconds: 600,
  max_node_executions: 120,
  max_parallel_nodes: 4,
  max_fan_out_items: 10,
  max_task_seconds: 600,
  max_provider_calls: 50,
  max_artifact_bytes: 20_971_520,
  default_retry: {
    max_attempts: 2,
    initial_backoff_ms: 250,
    max_backoff_ms: 5000,
    multiplier: 2,
    jitter: true,
  },
}

const makeId = () => crypto.randomUUID()

const mkNode = (
  id: string,
  type: string,
  x: number,
  y: number,
  label: string,
  config: WorkflowNode["config"] = {},
  extra?: Partial<Pick<WorkflowNode, "input_bindings" | "metadata">>,
): WorkflowNode => ({
  id,
  type,
  position: { x, y },
  config,
  metadata: { label, ...(extra?.metadata ?? {}) },
  credential_refs: {},
  resource_refs: {},
  ...(extra?.input_bindings ? { input_bindings: extra.input_bindings } : {}),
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

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: "blank",
    name: "Blank Workflow",
    description: "Start from an empty canvas and drag nodes from the palette.",
    difficulty: "Starter",
    nodeCount: 0,
    tags: ["Empty"],
    build: () => null,
  },
  {
    id: "simple-ai-review",
    name: "Simple AI Prompt → Review → Output",
    description: "Generate text with an LLM, pause for human review, and return the result.",
    difficulty: "Starter",
    nodeCount: 5,
    tags: ["AI", "Prompt", "Human Review"],
    build: (workflowId, name) => {
      const nIn = makeId()
      const nPrompt = makeId()
      const nLlm = makeId()
      const nReview = makeId()
      const nOut = makeId()
      return {
        schema_version: "1.0",
        workflow_id: workflowId,
        name,
        input_schema: {
          type: "object",
          required: ["topic"],
          properties: { topic: { type: "string" } },
        },
        output_schema: { type: "object", additionalProperties: true },
        nodes: [
          mkNode(nIn, "data.input@1", 40, 160, "Start Input"),
          mkNode(nPrompt, "ai.prompt-template@1", 300, 160, "Draft Prompt", {
            template: "Write a clear 3-sentence summary about: {{topic}}",
            required_variables: ["topic"],
          }),
          mkNode(nLlm, "ai.chat-model@1", 560, 160, "AI Writer", {
            model: "muse-ember-1.1",
            max_output_tokens: 4096,
            timeout_seconds: 120,
          }),
          mkNode(nReview, "human.review@1", 820, 160, "Review Output", {
            title: "Review AI draft",
            allowed_response_schema: {
              type: "object",
              required: ["text"],
              properties: { text: { type: "string" } },
            },
          }),
          mkNode(nOut, "data.output@1", 1080, 160, "Final Output"),
        ],
        edges: [
          mkEdge(nIn, "value", nPrompt, "variables"),
          mkEdge(nPrompt, "text", nLlm, "prompt"),
          mkEdge(nLlm, "response", nReview, "value"),
          mkEdge(nReview, "value", nOut, "value"),
        ],
        execution_policy: DEFAULT_POLICY,
      }
    },
  },
  {
    id: "branching-condition",
    name: "Branching Router (Condition)",
    description: "Route items down a True or False path based on a score threshold.",
    difficulty: "Starter",
    nodeCount: 5,
    tags: ["Condition", "Branching", "AI"],
    build: (workflowId, name) => {
      const nIn = makeId()
      const nCond = makeId()
      const nPrompt = makeId()
      const nOutTrue = makeId()
      const nOutFalse = makeId()
      return {
        schema_version: "1.0",
        workflow_id: workflowId,
        name,
        input_schema: {
          type: "object",
          required: ["topic", "score"],
          properties: {
            topic: { type: "string" },
            score: { type: "number" },
          },
        },
        output_schema: { type: "object", additionalProperties: true },
        nodes: [
          mkNode(nIn, "data.input@1", 40, 180, "Input Payload"),
          mkNode(nCond, "control.condition@1", 300, 180, "Score ≥ 0.5?", {
            condition: {
              op: "gte",
              left: { kind: "path", value: `/node_outputs/${nIn}/value/score` },
              right: { kind: "literal", value: 0.5 },
            },
          }),
          mkNode(nPrompt, "ai.prompt-template@1", 580, 80, "High-Score Path", {
            template: "Approved high-priority topic: {{topic}}",
            required_variables: ["topic"],
          }),
          mkNode(nOutTrue, "data.output@1", 860, 80, "Approved Output"),
          mkNode(nOutFalse, "data.output@1", 580, 290, "Bypass Output"),
        ],
        edges: [
          mkEdge(nIn, "value", nCond, "value"),
          mkEdge(nCond, "true", nPrompt, "variables"),
          mkEdge(nPrompt, "text", nOutTrue, "value"),
          mkEdge(nCond, "false", nOutFalse, "value"),
        ],
        execution_policy: DEFAULT_POLICY,
      }
    },
  },
  {
    id: "human-approval-loop",
    name: "Human Approval Loop",
    description: "Repeat AI generation with human feedback until approved (bounded loop).",
    difficulty: "Intermediate",
    nodeCount: 6,
    tags: ["Loop", "AI", "Human Review"],
    build: (workflowId, name) => {
      const nIn = makeId()
      const nLoop = makeId()
      const nPrompt = makeId()
      const nLlm = makeId()
      const nReview = makeId()
      const nOut = makeId()
      return {
        schema_version: "1.0",
        workflow_id: workflowId,
        name,
        input_schema: {
          type: "object",
          required: ["prompt"],
          properties: { prompt: { type: "string" } },
        },
        output_schema: { type: "object", additionalProperties: true },
        nodes: [
          mkNode(nIn, "data.input@1", 40, 180, "Initial Prompt"),
          mkNode(nLoop, "control.loop@1", 300, 180, "Approval Loop", {
            max_iterations: 5,
            on_limit: "done",
            exit_condition: {
              op: "eq",
              left: { kind: "path", value: "/loop/approved" },
              right: { kind: "literal", value: true },
            },
          }),
          mkNode(nPrompt, "ai.prompt-template@1", 560, 60, "Build Prompt", {
            template: "{{prompt}}",
            required_variables: ["prompt"],
          }),
          mkNode(nLlm, "ai.chat-model@1", 820, 60, "AI Generator", {
            model: "muse-ember-1.1",
            max_output_tokens: 4096,
            timeout_seconds: 120,
          }),
          mkNode(nReview, "human.review@1", 1080, 60, "Approve or Revise", {
            title: "Approve the generated answer?",
            instructions: "Set approved=true to exit the loop, or approved=false to try again.",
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
          mkNode(nOut, "data.output@1", 560, 290, "Approved Result"),
        ],
        edges: [
          mkEdge(nIn, "value", nLoop, "iteration"),
          mkEdge(nLoop, "body", nPrompt, "variables"),
          mkEdge(nPrompt, "text", nLlm, "prompt"),
          mkEdge(nLlm, "response", nReview, "value"),
          mkEdge(nReview, "value", nLoop, "iteration", "continue"),
          mkEdge(nLoop, "done", nOut, "value"),
        ],
        execution_policy: DEFAULT_POLICY,
      }
    },
  },
  {
    id: "parallel-batch",
    name: "Parallel Batch (For Each + Collect)",
    description: "Process a list of items concurrently and collect all results into one summary.",
    difficulty: "Intermediate",
    nodeCount: 5,
    tags: ["For Each", "Collect", "Batch"],
    build: (workflowId, name) => {
      const nIn = makeId()
      const nFe = makeId()
      const nItem = makeId()
      const nCol = makeId()
      const nOut = makeId()
      return {
        schema_version: "1.0",
        workflow_id: workflowId,
        name,
        input_schema: {
          type: "object",
          required: ["items"],
          properties: { items: { type: "array", items: { type: "string" } } },
        },
        output_schema: { type: "object", additionalProperties: true },
        nodes: [
          mkNode(nIn, "data.input@1", 40, 180, "Items List"),
          mkNode(nFe, "control.for-each@1", 300, 180, "Batch Fan-Out", {
            max_items: 10,
            concurrency: 2,
            item_timeout_seconds: 60,
            ordering: "preserve_input",
            failure_policy: "continue",
          }),
          mkNode(nItem, "ai.prompt-template@1", 560, 80, "Process Item", {
            template: "Processed: {{item}}",
            required_variables: ["item"],
          }),
          mkNode(nCol, "control.collect@1", 560, 270, "Collect Results", {
            ordering: "preserve_input",
            artifact_threshold_bytes: 1_048_576,
          }),
          mkNode(nOut, "data.output@1", 820, 270, "Batch Output"),
        ],
        edges: [
          mkEdge(nIn, "value", nFe, "items"),
          mkEdge(nFe, "item", nItem, "variables"),
          mkEdge(nFe, "done", nCol, "items"),
          mkEdge(nCol, "result", nOut, "value"),
        ],
        execution_policy: DEFAULT_POLICY,
      }
    },
  },
  {
    id: "youtube-storyboard",
    name: "YouTube Video Storyboard Generator",
    description:
      "Full 4-stage pipeline: Idea approval loop → 2 scripts + AI storyboard images → Pick best → Multi-round script review loop.",
    difficulty: "Advanced",
    nodeCount: 18,
    tags: ["Loop", "For Each", "Image Gen", "Human Review"],
    build: (workflowId, name) => {
      const IN = makeId()
      const L1 = makeId()
      const P1 = makeId()
      const M1 = makeId()
      const H1 = makeId()
      const P2 = makeId()
      const M2 = makeId()
      const FE = makeId()
      const P_IMG = makeId()
      const IMG = makeId()
      const COL = makeId()
      const MRG = makeId()
      const H2 = makeId()
      const L2 = makeId()
      const P3 = makeId()
      const M3 = makeId()
      const H3 = makeId()
      const OUT = makeId()

      return {
        schema_version: "1.0",
        workflow_id: workflowId,
        name,
        input_schema: {
          type: "object",
          required: ["topic", "target_audience", "items"],
          properties: {
            topic: { type: "string" },
            target_audience: { type: "string" },
            items: { type: "array", items: { type: "string" } },
          },
        },
        output_schema: { type: "object", additionalProperties: true },
        nodes: [
          mkNode(IN, "data.input@1", 40, 280, "Video Topic & Scenes"),
          mkNode(L1, "control.loop@1", 300, 280, "Stage 1: Idea Loop", {
            max_iterations: 5,
            on_limit: "done",
            exit_condition: {
              op: "eq",
              left: { kind: "path", value: "/loop/approved" },
              right: { kind: "literal", value: true },
            },
          }),
          mkNode(P1, "ai.prompt-template@1", 580, 60, "Idea Prompt", {
            template:
              "Propose 1 viral YouTube video idea for topic: '{{topic}}' targeting {{target_audience}}. Keep it under 100 words with Title, Hook, and Angle.",
            required_variables: ["topic", "target_audience"],
          }),
          mkNode(
            M1,
            "ai.chat-model@1",
            860,
            60,
            "Idea Generator",
            {
              model: "muse-ember-1.1",
              max_output_tokens: 8192,
              timeout_seconds: 120,
            },
            { metadata: { pause_after: true } },
          ),
          mkNode(H1, "human.review@1", 1140, 60, "Approve Idea", {
            title: "Stage 1: Approve Video Idea",
            instructions:
              "Set approved=true to finalize the idea and generate scripts + storyboard images, or approved=false to regenerate.",
            allowed_response_schema: {
              type: "object",
              required: ["topic", "target_audience", "approved", "idea", "items"],
              properties: {
                topic: { type: "string" },
                target_audience: { type: "string" },
                approved: { type: "boolean" },
                idea: { type: "string" },
                items: { type: "array", items: { type: "string" } },
              },
            },
          }),
          mkNode(P2, "ai.prompt-template@1", 580, 320, "Scripts Prompt", {
            template:
              "Write 2 distinct YouTube video scripts with short scene-by-scene storyboards for this approved idea: {{idea}} (topic: {{topic}}, audience: {{target_audience}}). Label them Variant A and Variant B. Keep each concise (under 150 words).",
            required_variables: ["idea"],
          }),
          mkNode(
            M2,
            "ai.chat-model@1",
            860,
            320,
            "Script Variants",
            {
              model: "muse-ember-1.1",
              max_output_tokens: 8192,
              timeout_seconds: 120,
            },
            { metadata: { pause_after: true } },
          ),
          mkNode(FE, "control.for-each@1", 580, 560, "Scene Fan-Out", {
            max_items: 5,
            concurrency: 2,
            item_timeout_seconds: 120,
            ordering: "preserve_input",
            failure_policy: "continue",
          }),
          mkNode(P_IMG, "ai.prompt-template@1", 860, 560, "Frame Prompt", {
            template: "Cinematic YouTube storyboard frame, high detail, 16:9 composition: {{item}}",
            required_variables: ["item"],
          }),
          mkNode(IMG, "ai.image-generate@1", 1140, 560, "Storyboard Frame", {
            model: "muse-image-2.0",
            size: "1024x1024",
            timeout_seconds: 120,
          }),
          mkNode(COL, "control.collect@1", 1420, 560, "Collect Frames", {
            ordering: "preserve_input",
            artifact_threshold_bytes: 1_048_576,
          }),
          mkNode(MRG, "control.merge@1", 1420, 320, "Merge Scripts & Images", {
            on_conflict: "reject",
            mappings: [
              { source_port: "branch_a", source_path: "/text", target_path: "/scripts" },
              {
                source_port: "branch_b",
                source_path: "/successes",
                target_path: "/storyboard_images",
              },
            ],
          }),
          mkNode(H2, "human.review@1", 1700, 320, "Pick Best Script", {
            title: "Stage 3: Pick Best Script Variant",
            instructions:
              "Review the script variants and generated storyboard images, then paste your chosen script into selected_script and add revision feedback.",
            allowed_response_schema: {
              type: "object",
              required: ["approved", "selected_script", "feedback"],
              properties: {
                approved: { type: "boolean" },
                selected_script: { type: "string" },
                feedback: { type: "string" },
              },
            },
          }),
          mkNode(L2, "control.loop@1", 1980, 320, "Stage 4: Review Loop", {
            max_iterations: 4,
            on_limit: "done",
            exit_condition: {
              op: "eq",
              left: { kind: "path", value: "/loop/approved" },
              right: { kind: "literal", value: true },
            },
          }),
          mkNode(P3, "ai.prompt-template@1", 2260, 100, "Polish Prompt", {
            template:
              "Polish and revise this YouTube video script & storyboard using this reviewer feedback: {{feedback}}.\n\nCurrent Script:\n{{selected_script}}",
            required_variables: ["feedback", "selected_script"],
          }),
          mkNode(
            M3,
            "ai.chat-model@1",
            2540,
            100,
            "Script Polisher",
            {
              model: "muse-ember-1.1",
              max_output_tokens: 8192,
              timeout_seconds: 120,
            },
            { metadata: { pause_after: true } },
          ),
          mkNode(H3, "human.review@1", 2820, 100, "Final Approval", {
            title: "Stage 4: Multi-Round Script Review",
            instructions:
              "Set approved=true to finalize the script & storyboard, or approved=false with feedback for another revision round.",
            allowed_response_schema: {
              type: "object",
              required: ["approved", "selected_script", "feedback"],
              properties: {
                approved: { type: "boolean" },
                selected_script: { type: "string" },
                feedback: { type: "string" },
              },
            },
          }),
          mkNode(OUT, "data.output@1", 2260, 400, "Final Storyboard"),
        ],
        edges: [
          mkEdge(IN, "value", L1, "iteration"),
          mkEdge(L1, "body", P1, "variables"),
          mkEdge(P1, "text", M1, "prompt"),
          mkEdge(M1, "response", H1, "value"),
          mkEdge(H1, "value", L1, "iteration", "continue"),
          mkEdge(L1, "done", P2, "variables"),
          mkEdge(P2, "text", M2, "prompt"),
          mkEdge(L1, "done", FE, "items"),
          mkEdge(FE, "item", P_IMG, "variables"),
          mkEdge(P_IMG, "text", IMG, "prompt"),
          mkEdge(FE, "done", COL, "items"),
          mkEdge(M2, "response", MRG, "branch_a"),
          mkEdge(COL, "result", MRG, "branch_b"),
          mkEdge(MRG, "value", H2, "value"),
          mkEdge(H2, "value", L2, "iteration"),
          mkEdge(L2, "body", P3, "variables"),
          mkEdge(P3, "text", M3, "prompt"),
          mkEdge(M3, "response", H3, "value"),
          mkEdge(H3, "value", L2, "iteration", "continue"),
          mkEdge(L2, "done", OUT, "value"),
        ],
        execution_policy: DEFAULT_POLICY,
      }
    },
  },
  {
    id: "daily-research-brief",
    name: "Daily Research Brief (Cited + AI Gate)",
    description:
      "Runs durable cited web research on your topic and seed URLs, drafts an executive brief with a sticky Live AI Gate so you can edit or regenerate, and outputs the final report.",
    difficulty: "Intermediate",
    nodeCount: 5,
    tags: ["Research", "Cited", "AI Gate"],
    build: (workflowId, name) => {
      const nIn = makeId()
      const nRes = makeId()
      const nPrompt = makeId()
      const nLlm = makeId()
      const nOut = makeId()
      return {
        schema_version: "1.0",
        workflow_id: workflowId,
        name,
        input_schema: {
          type: "object",
          required: ["question"],
          properties: {
            question: { type: "string" },
            seed_sources: { type: "array", items: { type: "string" } },
          },
        },
        output_schema: { type: "object", additionalProperties: true },
        nodes: [
          mkNode(nIn, "data.input@1", 40, 160, "Topic & Sources"),
          mkNode(nRes, "research.deep-research@1", 300, 160, "Deep Research", {
            max_sources: 5,
            depth: "standard",
            max_elapsed_seconds: 60,
            max_provider_calls: 10,
            report_format: "markdown",
          }),
          mkNode(nPrompt, "ai.prompt-template@1", 580, 160, "Brief Prompt", {
            template:
              "Turn the following cited research summary into a crisp 5-bullet daily executive brief with action items:\n\n{{executive_summary}}",
            required_variables: ["executive_summary"],
          }),
          mkNode(
            nLlm,
            "ai.chat-model@1",
            860,
            160,
            "Executive Brief Writer",
            {
              model: "muse-ember-1.1",
              max_output_tokens: 4096,
              timeout_seconds: 120,
            },
            { metadata: { pause_after: true } },
          ),
          mkNode(nOut, "data.output@1", 1140, 160, "Final Brief"),
        ],
        edges: [
          mkEdge(nIn, "value", nRes, "request"),
          mkEdge(nRes, "report", nPrompt, "variables"),
          mkEdge(nPrompt, "text", nLlm, "prompt"),
          mkEdge(nLlm, "response", nOut, "value"),
        ],
        execution_policy: DEFAULT_POLICY,
      }
    },
  },
]
