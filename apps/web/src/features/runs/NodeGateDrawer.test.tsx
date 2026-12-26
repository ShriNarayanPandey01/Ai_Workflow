import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { executionApi } from "@/api/resources"
import { NodeGateDrawer } from "./NodeGateDrawer"

vi.mock("@/api/resources", () => ({
  executionApi: {
    listNodeVersions: vi.fn(),
    regenerateNodeGate: vi.fn(),
    approveNodeGate: vi.fn(),
  },
  modelProviderApi: {
    list: vi.fn().mockResolvedValue({ items: [] }),
  },
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const renderDrawer = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <NodeGateDrawer
        projectId="p1"
        runId="r1"
        nodeId="n1"
        nodeLabel="Script Writer"
        nodeType="ai.chat-model@1"
        runNode={{
          nodeId: "n1",
          attempt: 1,
          status: "WAITING",
          gateState: "AWAITING_GATE",
          activeVersion: 2,
          provenance: "ai_regenerated",
        }}
        onClose={vi.fn()}
      />
    </QueryClientProvider>,
  )
}

describe("NodeGateDrawer", () => {
  it("shows version strip, regenerates with feedback, edits output, and approves", async () => {
    vi.mocked(executionApi.listNodeVersions).mockResolvedValue([
      {
        nodeId: "n1",
        version: 1,
        nodeType: "ai.chat-model@1",
        output: { response: { text: "Draft v1" } },
        provenance: "ai_generated",
        createdAt: "2026-12-24T10:00:00Z",
      },
      {
        nodeId: "n1",
        version: 2,
        nodeType: "ai.chat-model@1",
        output: { response: { text: "Punchier v2" } },
        feedback: "Make it punchier",
        provenance: "ai_regenerated",
        totalTokens: 42,
        durationMs: 1200,
        createdAt: "2026-12-24T10:00:05Z",
      },
    ])
    vi.mocked(executionApi.regenerateNodeGate).mockResolvedValue({
      nodeId: "n1",
      attempt: 1,
      status: "WAITING",
      gateState: "AWAITING_GATE",
      activeVersion: 3,
    })
    vi.mocked(executionApi.approveNodeGate).mockResolvedValue({
      nodeId: "n1",
      attempt: 1,
      status: "SUCCEEDED",
      gateState: "RELEASED",
      activeVersion: 2,
    })

    renderDrawer()

    await waitFor(() => expect(screen.getByText("Punchier v2")).toBeInTheDocument())
    expect(screen.getByRole("button", { name: "v1" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "v2" })).toBeInTheDocument()

    // Regenerate with feedback
    fireEvent.change(screen.getByLabelText("Feedback for regeneration"), {
      target: { value: "Tighten the intro" },
    })
    fireEvent.click(screen.getByRole("button", { name: /Regenerate with Feedback/i }))
    await waitFor(() =>
      expect(executionApi.regenerateNodeGate).toHaveBeenCalledWith("p1", "r1", "n1", "Tighten the intro"),
    )

    // Edit output & Save & Continue
    fireEvent.click(screen.getByRole("button", { name: /Edit Output/i }))
    fireEvent.change(screen.getByLabelText("Edit gated output"), {
      target: { value: "My edited script" },
    })
    fireEvent.click(screen.getByRole("button", { name: /Save & Continue/i }))
    await waitFor(() =>
      expect(executionApi.approveNodeGate).toHaveBeenCalledWith("p1", "r1", "n1", {
        editedOutput: { response: { text: "My edited script" } },
      }),
    )
  })
})
