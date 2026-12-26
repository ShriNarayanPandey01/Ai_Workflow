import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { GenerateWorkflowResponse, NodeManifest, WorkflowDefinition } from "@/api/types"
import { AiWorkflowChatPanel } from "./AiWorkflowChatPanel"

afterEach(cleanup)

beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
  }
})

let uuidCounter = 0
beforeEach(() => {
  uuidCounter = 0
  vi.spyOn(globalThis.crypto, "randomUUID").mockImplementation(() => {
    uuidCounter += 1
    const suffix = String(uuidCounter).padStart(12, "0")
    return `11111111-1111-4111-8111-${suffix}` as `${string}-${string}-${string}-${string}-${string}`
  })
})

const generateMock = vi.fn<(...args: unknown[]) => Promise<GenerateWorkflowResponse>>()

vi.mock("@/api/resources", () => ({
  modelProviderApi: {
    list: vi.fn(async () => ({ items: [] })),
  },
  workflowApi: {
    generate: (...args: unknown[]) => generateMock(...args),
  },
}))

const sampleDef: WorkflowDefinition = {
  schema_version: "1.0",
  workflow_id: "11111111-1111-4111-8111-111111111100",
  name: "Generated",
  input_schema: { type: "object" },
  output_schema: { type: "object" },
  nodes: [
    { id: "n1", type: "data.input@1", position: { x: 0, y: 0 }, config: {}, metadata: { label: "Start" } },
    { id: "n2", type: "data.output@1", position: { x: 260, y: 0 }, config: {}, metadata: { label: "End" } },
  ],
  edges: [{ id: "e1", source_node_id: "n1", source_port: "value", target_node_id: "n2", target_port: "value" }],
  execution_policy: {
    timeout_seconds: 300,
    max_node_executions: 50,
    max_parallel_nodes: 4,
    max_fan_out_items: 10,
    max_task_seconds: 600,
    max_provider_calls: 20,
    max_artifact_bytes: 1048576,
    default_retry: { max_attempts: 1, initial_backoff_ms: 100, max_backoff_ms: 1000, multiplier: 2, jitter: false },
  },
}

const catalog: NodeManifest[] = []

function renderPanel(onApply = vi.fn()) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <AiWorkflowChatPanel
        projectId="proj-1"
        workflowId="wf-1"
        catalog={catalog}
        currentCanvasDefinition={null}
        hasExistingNodes={false}
        open={true}
        onClose={vi.fn()}
        onApply={onApply}
      />
    </QueryClientProvider>,
  )
  return { onApply }
}

describe("AiWorkflowChatPanel", () => {
  it("shows preview and only applies after clicking Apply to canvas when valid", async () => {
    generateMock.mockResolvedValueOnce({
      reply: "I built an echo workflow.",
      summary: "Passes input directly to output.",
      stages: ["Input", "Output"],
      definition: sampleDef,
      hasGraph: true,
      valid: true,
      errors: [],
      attempts: 1,
      provider: "gemini",
      model: "gemini-3.5-flash",
    })
    const user = userEvent.setup()
    const { onApply } = renderPanel()

    await user.type(screen.getByLabelText("Describe workflow to AI"), "Echo input to output")
    await user.click(screen.getByLabelText("Send prompt"))

    await waitFor(() => expect(screen.getByText("Valid · Ready to apply")).toBeInTheDocument())
    expect(screen.getByText("Start")).toBeInTheDocument()
    expect(screen.getByText("End")).toBeInTheDocument()
    expect(onApply).not.toHaveBeenCalled()

    await user.click(screen.getByRole("button", { name: /Apply to canvas/i }))
    expect(onApply).toHaveBeenCalledWith(sampleDef)
  })

  it("disables Apply to canvas and offers Retry repair when validation fails", async () => {
    generateMock.mockResolvedValueOnce({
      reply: "Draft has an issue.",
      summary: "Needs repair.",
      stages: ["Loop"],
      definition: sampleDef,
      hasGraph: true,
      valid: false,
      errors: [{ code: "LOOP_UNBOUNDED", message: "max_iterations required" }],
      attempts: 4,
      provider: "gemini",
      model: "gemini-3.5-flash",
    })
    const user = userEvent.setup()
    renderPanel()

    await user.type(screen.getByLabelText("Describe workflow to AI"), "Broken loop")
    await user.click(screen.getByLabelText("Send prompt"))

    await waitFor(() => expect(screen.getByText(/Cannot apply until valid/i)).toBeInTheDocument())
    expect(screen.getByRole("button", { name: /Apply to canvas/i })).toBeDisabled()
    expect(screen.getByRole("button", { name: /Retry repair/i })).toBeEnabled()
  })
})
