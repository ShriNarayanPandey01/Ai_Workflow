import { describe, expect, it } from "vitest"
import { useUiModeStore } from "./uiMode"

describe("useUiModeStore", () => {
  it("defaults to simple and toggles between simple and pro", () => {
    useUiModeStore.getState().setMode("simple")
    expect(useUiModeStore.getState().mode).toBe("simple")

    useUiModeStore.getState().toggleMode()
    expect(useUiModeStore.getState().mode).toBe("pro")

    useUiModeStore.getState().toggleMode()
    expect(useUiModeStore.getState().mode).toBe("simple")
  })
})
