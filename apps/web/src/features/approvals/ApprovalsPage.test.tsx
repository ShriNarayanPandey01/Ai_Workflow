import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, describe, expect, it, vi } from "vitest"
import { approvalApi, executionApi } from "@/api/resources"
import { ApprovalsPage } from "./ApprovalsPage"

vi.mock("@/api/resources", () => ({
  approvalApi: {
    list: vi.fn(),
    listGates: vi.fn(),
    decide: vi.fn(),
  },
  executionApi: {
    approveNodeGate: vi.fn(),
  },
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("ApprovalsPage", () => {
  it("renders unified Needs My Attention inbox with both Live AI Gates and Human Approvals", async () => {
    vi.mocked(approvalApi.list).mockResolvedValue([
      {
        approvalId: "a1",
        runId: "11111111-1111-4111-8111-111111111111",
        projectId: "p1",
        nodeId: "22222222-2222-4222-8222-222222222222",
        interruptId: "i1",
        status: "PENDING",
        request: { note: "Approve publish" },
        createdAt: "2026-12-24T10:00:00Z",
      },
    ])
    vi.mocked(approvalApi.listGates).mockResolvedValue([
      {
        runId: "33333333-3333-4333-8333-333333333333",
        projectId: "p1",
        workflowId: "w1",
        nodeId: "44444444-4444-4444-8444-444444444444",
        gateId: "g1",
        activeVersion: 2,
        provenance: "ai_regenerated",
        output: { response: { text: "Polished script draft" } },
        updatedAt: "2026-12-24T10:05:00Z",
      },
    ])
    vi.mocked(executionApi.approveNodeGate).mockResolvedValue({
      nodeId: "44444444-4444-4444-8444-444444444444",
      attempt: 1,
      status: "SUCCEEDED",
      gateState: "RELEASED",
      activeVersion: 2,
    })

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ApprovalsPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )

    await waitFor(() => expect(screen.getByText("Polished script draft")).toBeInTheDocument())
    expect(screen.getByText("Approve publish")).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: /All \(2\)/i })).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: /Live AI Gates \(1\)/i })).toBeInTheDocument()
    expect(screen.getByRole("tab", { name: /Approvals \(1\)/i })).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Approve v2/i }))
    await waitFor(() =>
      expect(executionApi.approveNodeGate).toHaveBeenCalledWith(
        "p1",
        "33333333-3333-4333-8333-333333333333",
        "44444444-4444-4444-8444-444444444444",
        { selectedVersion: 2 },
      ),
    )
  })
})
