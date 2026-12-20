import type { NodeManifest } from "@/api/types"

export type NodeGuidance = {
  summary: string
  whenToUse: string
  connectionTip?: string
}

const GUIDANCE_MAP: Record<string, NodeGuidance> = {
  "data.input@1": {
    summary: "Entry point that receives your workflow's starting JSON data.",
    whenToUse: "Place one at the start of every workflow to define inputs like topic, prompt, or items.",
    connectionTip: "Connect value to the first step (such as Prompt Template, Condition, or Loop).",
  },
  "data.output@1": {
    summary: "Final exit point that returns the workflow's result JSON.",
    whenToUse: "Connect the last step of each branch to an Output node.",
    connectionTip: "The run returns the exact payload delivered to value.",
  },
  "ai.prompt-template@1": {
    summary: "Fills {{variable}} placeholders inside a prompt using data from the previous node.",
    whenToUse: "Use before Chat Model or Image Generate to build dynamic prompts.",
    connectionTip: "Only scalar fields (text, numbers, booleans) can be substituted into {{variable}}.",
  },
  "ai.chat-model@1": {
    summary: "Sends a prompt to your chosen LLM provider and returns generated text.",
    whenToUse: "Use for writing ideas, scripts, summaries, analysis, or structured JSON responses.",
    connectionTip: "Connect Prompt Template.text → prompt, then pick Provider & Model in Config.",
  },
  "ai.agent@1": {
    summary: "Autonomous AI agent that reasons over a goal and calls attached tool nodes.",
    whenToUse: "Use when the model should decide which tools to invoke across multiple turns.",
    connectionTip: "Pick a Provider & Model in Config and optionally attach tool edges.",
  },
  "ai.image-generate@1": {
    summary: "Generates an image from a text prompt and saves it as a workflow artifact.",
    whenToUse: "Use for YouTube thumbnails, storyboard frames, or visual concepts.",
    connectionTip: "Connect Prompt Template.text → prompt. Pick Provider & Model (e.g. Muse Image 2.0).",
  },
  "control.condition@1": {
    summary: "Branches your workflow down a true or false path based on a rule.",
    whenToUse: "Use to skip steps, route high/low scores, or choose between two handlers.",
    connectionTip: "Connect both true and false output handles to separate downstream nodes.",
  },
  "control.loop@1": {
    summary: "Repeats a group of nodes until an exit condition is met or max_iterations is reached.",
    whenToUse: "Ideal for iterative AI draft → human feedback → polish cycles.",
    connectionTip:
      "Set max_iterations and exit_condition. Wire the loop body's final output back into iteration to continue, and wire done to the next stage.",
  },
  "control.for-each@1": {
    summary: "Runs a sub-step once for every item in an array with bounded concurrency.",
    whenToUse: "Use for batch work like generating one storyboard image per scene prompt.",
    connectionTip:
      "Connect item to your per-item node, and connect done (NOT the body node!) to Collect.items.",
  },
  "control.collect@1": {
    summary: "Gathers results from a For Each fan-out into a single ordered summary.",
    whenToUse: "Place right after a For Each step to continue the main workflow.",
    connectionTip: "Connect For Each.done → Collect.items.",
  },
  "control.merge@1": {
    summary: "Combines outputs from two branches into one unified JSON object.",
    whenToUse: "Use after parallel steps (e.g., merging generated scripts with storyboard images).",
    connectionTip: "Configure mappings to pick fields from branch_a and branch_b without conflicts.",
  },
  "human.approval@1": {
    summary: "Pauses the workflow until a human clicks Approve or Reject.",
    whenToUse: "Use as a simple yes/no safety gate before publishing or external actions.",
    connectionTip: "Run status becomes WAITING (HUMAN) until a reviewer decides in the Run panel.",
  },
  "human.review@1": {
    summary: "Pauses the workflow so a human can edit or return structured JSON data.",
    whenToUse: "Use when a reviewer needs to pick an option, leave feedback, or approve inside a Loop.",
    connectionTip: "Submit JSON wrapped as { \"value\": { ... } } using the Submit Review button.",
  },
  "action.http-request@1": {
    summary: "Calls an external HTTP API endpoint with safe SSRF checks.",
    whenToUse: "Use to fetch data, trigger webhooks, or integrate third-party services.",
    connectionTip: "Attach an http_header credential if the target API requires authentication.",
  },
  "rag.retrieve@1": {
    summary: "Searches an indexed project dataset for the most relevant text chunks.",
    whenToUse: "Use before Chat Model to ground answers in your uploaded documents.",
    connectionTip: "Select a dataset in Config and connect query text from an upstream node.",
  },
}

export const getNodeGuidance = (type: string, manifest?: NodeManifest): NodeGuidance => {
  const entry = GUIDANCE_MAP[type]
  if (entry) {
    return entry
  }
  const fallback = manifest?.description?.trim() || "Performs a step in your workflow."
  return {
    summary: fallback,
    whenToUse: fallback,
  }
}

export const getNodeDisplayLabel = (
  nodeType: string,
  metadata?: Record<string, unknown>,
  manifest?: NodeManifest,
): string => {
  const custom = metadata?.label
  if (typeof custom === "string" && custom.trim()) {
    return custom.trim()
  }
  return manifest?.display_name ?? nodeType
}

export const getNodeNote = (metadata?: Record<string, unknown>): string | undefined => {
  const note = metadata?.note
  if (typeof note === "string" && note.trim()) {
    return note.trim()
  }
  return undefined
}
