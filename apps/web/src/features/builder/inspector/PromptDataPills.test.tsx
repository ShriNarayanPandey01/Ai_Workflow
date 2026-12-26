import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { PromptDataPills } from "./PromptDataPills"
import type { PromptDataPill } from "./bindingOptions"

describe("PromptDataPills", () => {
  it("renders clickable pills and invokes onInsert when clicked", () => {
    const pill: PromptDataPill = {
      id: "n1:value:/topic",
      name: "topic",
      sourceNodeId: "n1",
      sourceNodeLabel: "Start Input",
      sourcePort: "value",
      sourcePath: "/topic",
      type: "string",
      scalar: true,
      samplePreview: '"AI Agents"',
    }
    const onInsert = vi.fn()

    render(
      <TooltipProvider>
        <PromptDataPills pills={[pill]} template="Write about:" onInsert={onInsert} />
      </TooltipProvider>,
    )

    fireEvent.click(screen.getByRole("button", { name: /topic/i }))
    expect(onInsert).toHaveBeenCalledWith(pill)
  })
})
