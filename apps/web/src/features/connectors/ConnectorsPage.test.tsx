import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, describe, expect, it, vi } from "vitest"
import { customNodeApi } from "@/api/resources"
import { ConnectorsPage } from "./ConnectorsPage"

vi.mock("@/api/resources", () => ({
  customNodeApi: {
    list: vi.fn(),
    create: vi.fn(),
    updateVisibility: vi.fn(),
    remove: vi.fn(),
  },
}))

const renderPage = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={["/projects/proj-1/connectors"]}>
        <Routes>
          <Route path="/projects/:projectId/connectors" element={<ConnectorsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("ConnectorsPage", () => {
  it("lists Marketplace blueprints and installs a blueprint to the project", async () => {
    vi.mocked(customNodeApi.list).mockResolvedValue([])
    vi.mocked(customNodeApi.create).mockResolvedValue({
      id: "cn-1",
      projectId: "proj-1",
      workspaceId: "ws-1",
      nodeType: "custom.slack-discord-alert@1",
      displayName: "Slack / Discord Alert",
      description: "Send a JSON message payload to a Slack or Discord incoming webhook.",
      category: "action",
      visibility: "PRIVATE",
      manifest: {
        type: "custom.slack-discord-alert@1",
        display_name: "Slack / Discord Alert",
        description: "Send a JSON message payload to a Slack or Discord incoming webhook.",
        category: "action",
        execution_owner: "execution-engine",
        inputs: [],
        outputs: [],
        config_schema: { type: "object" },
        credential_slots: [],
        resource_slots: [],
        ui: { icon: "globe", color_token: "action" },
      },
      connectorSpec: {
        method: "POST",
        url_template: "https://hooks.slack.com/services/REPLACE/ME/HERE",
      },
      ownedByProject: true,
      createdAt: "2026-12-24T10:00:00Z",
      updatedAt: "2026-12-24T10:00:00Z",
    })

    renderPage()

    await waitFor(() => expect(screen.getByText(/No custom connectors yet/i)).toBeInTheDocument())
    fireEvent.click(screen.getByRole("tab", { name: /Marketplace/i }))

    expect(screen.getByText("Slack / Discord Alert")).toBeInTheDocument()
    expect(screen.getByText("Notion Create Page")).toBeInTheDocument()

    const installButtons = screen.getAllByRole("button", { name: /Install to Project/i })
    fireEvent.click(installButtons[0])

    await waitFor(() =>
      expect(customNodeApi.create).toHaveBeenCalledWith(
        "proj-1",
        expect.objectContaining({
          displayName: "Slack / Discord Alert",
          connector: expect.objectContaining({
            method: "POST",
            urlTemplate: "https://hooks.slack.com/services/REPLACE/ME/HERE",
          }),
        }),
      ),
    )
  })

  it("opens Create Custom Connector dialog with live manifest preview and submits", async () => {
    vi.mocked(customNodeApi.list).mockResolvedValue([])
    vi.mocked(customNodeApi.create).mockResolvedValue({
      id: "cn-2",
      projectId: "proj-1",
      workspaceId: "ws-1",
      nodeType: "custom.linear-create-issue@1",
      displayName: "Linear Create Issue",
      description: "Create a Linear issue",
      category: "action",
      visibility: "PRIVATE",
      manifest: {
        type: "custom.linear-create-issue@1",
        display_name: "Linear Create Issue",
        description: "Create a Linear issue",
        category: "action",
        execution_owner: "execution-engine",
        inputs: [],
        outputs: [],
        config_schema: { type: "object" },
        credential_slots: [],
        resource_slots: [],
        ui: { icon: "globe", color_token: "action" },
      },
      connectorSpec: {
        method: "POST",
        url_template: "https://api.linear.app/graphql",
      },
      ownedByProject: true,
      createdAt: "2026-12-24T10:00:00Z",
      updatedAt: "2026-12-24T10:00:00Z",
    })

    renderPage()

    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /^Create Custom Connector$/i }).length).toBeGreaterThan(0),
    )
    fireEvent.click(screen.getAllByRole("button", { name: /^Create Custom Connector$/i })[0])

    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Linear Create Issue" } })
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Create a Linear issue" } })
    fireEvent.change(screen.getByLabelText("HTTPS URL template"), {
      target: { value: "https://api.linear.app/graphql" },
    })

    expect(screen.getByText(/custom\.linear-create-issue@1/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Save Connector/i }))

    await waitFor(() =>
      expect(customNodeApi.create).toHaveBeenCalledWith(
        "proj-1",
        expect.objectContaining({
          displayName: "Linear Create Issue",
          description: "Create a Linear issue",
          connector: expect.objectContaining({
            method: "POST",
            urlTemplate: "https://api.linear.app/graphql",
          }),
        }),
      ),
    )
  })
})
