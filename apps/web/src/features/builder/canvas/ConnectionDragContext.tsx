import { createContext, useContext } from "react"
import type { PortDefinition } from "@/api/types"

export type ActiveDragSource = {
  nodeId: string
  handleId: string
  handleType: "source" | "target"
  port?: PortDefinition
} | null

export const ConnectionDragContext = createContext<ActiveDragSource>(null)

export const useConnectionDrag = () => useContext(ConnectionDragContext)
