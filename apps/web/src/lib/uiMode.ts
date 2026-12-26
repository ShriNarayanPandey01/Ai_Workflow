import { create } from "zustand"

export type UiMode = "simple" | "pro"

const STORAGE_KEY = "aiw.uiMode"

const readStoredMode = (): UiMode => {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    return raw === "pro" ? "pro" : "simple"
  } catch {
    return "simple"
  }
}

const persistMode = (mode: UiMode) => {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, mode)
  } catch {
    /* ignore storage errors in restricted environments */
  }
}

type UiModeState = {
  mode: UiMode
  setMode: (mode: UiMode) => void
  toggleMode: () => void
}

export const useUiModeStore = create<UiModeState>((set, get) => ({
  mode: readStoredMode(),
  setMode: (mode) => {
    persistMode(mode)
    set({ mode })
  },
  toggleMode: () => {
    const next: UiMode = get().mode === "simple" ? "pro" : "simple"
    persistMode(next)
    set({ mode: next })
  },
}))

export const useUiMode = () => {
  const mode = useUiModeStore((s) => s.mode)
  const setMode = useUiModeStore((s) => s.setMode)
  const toggleMode = useUiModeStore((s) => s.toggleMode)
  return {
    mode,
    isSimple: mode === "simple",
    isPro: mode === "pro",
    setMode,
    toggleMode,
  }
}
