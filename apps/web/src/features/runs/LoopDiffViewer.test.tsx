import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { computeLineDiff, LoopDiffViewer } from "./LoopDiffViewer"

afterEach(cleanup)

describe("LoopDiffViewer", () => {
  it("computes added, removed, and unchanged lines", () => {
    const diff = computeLineDiff("line 1\nold hook\nline 3", "line 1\nnew punchy hook\nline 3")
    expect(diff).toEqual([
      { kind: "same", text: "line 1" },
      { kind: "removed", text: "old hook" },
      { kind: "added", text: "new punchy hook" },
      { kind: "same", text: "line 3" },
    ])
  })

  it("shows guidance when fewer than 2 iterations exist", () => {
    render(<LoopDiffViewer iterations={[{ round: 1, label: "Round 1", text: "Draft 1" }]} />)
    expect(screen.getByText(/at least 2 iterations/i)).toBeInTheDocument()
  })

  it("renders comparison selectors and diff counts for multiple rounds", () => {
    render(
      <LoopDiffViewer
        iterations={[
          { round: 1, label: "Round 1", text: "Intro\nOld ending" },
          { round: 2, label: "Round 2", text: "Intro\nStronger ending\nCTA" },
        ]}
      />,
    )
    expect(screen.getByLabelText("Compare earlier round")).toHaveValue("0")
    expect(screen.getByLabelText("Compare later round")).toHaveValue("1")
    expect(screen.getByText("+2")).toBeInTheDocument()
    expect(screen.getByText("-1")).toBeInTheDocument()
  })
})
