import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { NodeManifest } from "@/api/types"
import { TooltipProvider } from "@/components/ui/tooltip"
import { NodePalette } from "./NodePalette"

afterEach(cleanup)

const mkManifest = (type: string, displayName: string, category: string): NodeManifest => ({
  type,
  display_name: displayName,
  description: `${displayName} node description`,
  category,
  execution_owner: "execution-engine",
  inputs: [],
  outputs: [],
  config_schema: { type: "object" },
  credential_slots: [],
  resource_slots: [],
  ui: { icon: "box", color_token: category },
})

describe("NodePalette", () => {
  it("shows Deep Research by default while hiding remaining experimental stubs until toggled", () => {
    const catalog = [
      mkManifest("ai.chat-model@1", "Chat Model", "ai"),
      mkManifest("research.deep-research@1", "Deep Research", "research"),
      mkManifest("action.cleanup-plan@1", "Cleanup Plan", "action"),
      mkManifest("market.momentum-screen@1", "Momentum Screen", "market"),
    ]

    render(
      <TooltipProvider>
        <NodePalette catalog={catalog} onAdd={vi.fn()} />
      </TooltipProvider>,
    )

    expect(screen.getByText("Chat Model")).toBeInTheDocument()
    expect(screen.getByText("Deep Research")).toBeInTheDocument()
    expect(screen.queryByText("Cleanup Plan")).not.toBeInTheDocument()
    expect(screen.queryByText("Momentum Screen")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: /Show experimental/i }))

    expect(screen.getByText("Cleanup Plan")).toBeInTheDocument()
    expect(screen.getByText("Momentum Screen")).toBeInTheDocument()
  })
})
