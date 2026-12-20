import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor } from "@testing-library/react"
import { http, HttpResponse } from "msw"
import { setupServer } from "msw/node"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { ProviderModelPicker } from "./ProviderModelPicker"

const server = setupServer(
  http.get("/api/v1/model-providers", ({ request }) => {
    const url = new URL(request.url)
    const cap = url.searchParams.get("capability")
    const items = [
      {
        id: "meta",
        display_name: "Meta Muse API",
        api_style: "openai_compatible",
        default_base_url: "https://api.meta.ai/v1",
        capabilities: ["chat", "image"],
        models: {
          chat: [{ id: "muse-ember-1.1", display_name: "Muse Ember 1.1" }],
          image: [{ id: "muse-image-2.0", display_name: "Muse Image 2.0" }],
        },
      },
      {
        id: "gemini",
        display_name: "Google Gemini",
        api_style: "openai_compatible",
        default_base_url: "https://generativelanguage.googleapis.com/v1beta/openai",
        capabilities: ["chat", "image", "embedding"],
        models: {
          chat: [{ id: "gemini-3.5-flash", display_name: "Gemini 3.5 Flash" }],
          image: [{ id: "gemini-3.1-flash-image", display_name: "Nano Banana" }],
        },
      },
    ].filter((p) => !cap || p.capabilities.includes(cap))
    return HttpResponse.json({ items })
  }),
)

beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe("ProviderModelPicker", () => {
  it("loads providers for the requested capability and renders selectors", async () => {
    const onChange = vi.fn()
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    render(
      <QueryClientProvider client={queryClient}>
        <ProviderModelPicker
          capability="chat"
          config={{ provider: "meta", model: "muse-ember-1.1" }}
          onChange={onChange}
        />
      </QueryClientProvider>,
    )

    await waitFor(() => {
      expect(screen.getByLabelText("provider")).toBeTruthy()
      expect(screen.getByLabelText("model")).toBeTruthy()
    })
    expect(screen.getByRole("button", { name: "Advanced endpoint override" })).toBeTruthy()
  })
})
