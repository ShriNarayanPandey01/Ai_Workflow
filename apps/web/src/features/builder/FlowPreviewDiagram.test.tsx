import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import type { NodeManifest, WorkflowDefinition } from "@/api/types"
import { FlowPreviewDiagram } from "./FlowPreviewDiagram"

const manifest = (type: string, displayName: string, color = "ai"): NodeManifest => ({
  type,
  display_name: displayName,
  description: "",
  category: "ai",
  execution_owner: "execution-engine",
  inputs: [],
  outputs: [],
  config_schema: { type: "object" },
  credential_slots: [],
  resource_slots: [],
  ui: { icon: "box", color_token: color },
})

describe("FlowPreviewDiagram", () => {
  it("renders nodes, labels, and handles control.loop@1 cycles safely", () => {
    const def: WorkflowDefinition = {
      schema_version: "1.0",
      workflow_id: "11111111-1111-4111-8111-111111111100",
      name: "Loop Preview",
      input_schema: { type: "object" },
      output_schema: { type: "object" },
      nodes: [
        {
          id: "n-in",
          type: "data.input@1",
          position: { x: 0, y: 0 },
          config: {},
          metadata: { label: "Topic Input" },
        },
        {
          id: "n-loop",
          type: "control.loop@1",
          position: { x: 200, y: 0 },
          config: { max_iterations: 3 },
          metadata: { label: "Idea Loop" },
        },
        {
          id: "n-review",
          type: "human.review@1",
          position: { x: 400, y: 0 },
          config: {},
          metadata: { label: "Approve Idea" },
        },
        {
          id: "n-out",
          type: "data.output@1",
          position: { x: 600, y: 0 },
          config: {},
          metadata: { label: "Final Output" },
        },
      ],
      edges: [
        { id: "e1", source_node_id: "n-in", source_port: "value", target_node_id: "n-loop", target_port: "iteration" },
        { id: "e2", source_node_id: "n-loop", source_port: "body", target_node_id: "n-review", target_port: "value" },
        { id: "e3", source_node_id: "n-review", source_port: "value", target_node_id: "n-loop", target_port: "iteration", label: "continue" },
        { id: "e4", source_node_id: "n-loop", source_port: "done", target_node_id: "n-out", target_port: "value", label: "done" },
      ],
      execution_policy: {
        timeout_seconds: 300,
        max_node_executions: 50,
        max_parallel_nodes: 4,
        max_fan_out_items: 10,
        max_task_seconds: 600,
        max_provider_calls: 20,
        max_artifact_bytes: 1048576,
        default_retry: { max_attempts: 1, initial_backoff_ms: 100, max_backoff_ms: 1000, multiplier: 2, jitter: false },
      },
    }

    render(
      <FlowPreviewDiagram
        definition={def}
        catalog={[
          manifest("data.input@1", "Input", "data"),
          manifest("control.loop@1", "Loop", "control"),
          manifest("human.review@1", "Human Review", "human"),
          manifest("data.output@1", "Output", "data"),
        ]}
      />,
    )

    expect(screen.getByText("4 nodes")).toBeInTheDocument()
    expect(screen.getByText("4 edges")).toBeInTheDocument()
    expect(screen.getByText("Topic Input")).toBeInTheDocument()
    expect(screen.getByText("Idea Loop")).toBeInTheDocument()
    expect(screen.getByText("Approve Idea")).toBeInTheDocument()
    expect(screen.getByText("Final Output")).toBeInTheDocument()
    expect(screen.getByText("continue")).toBeInTheDocument()
    expect(screen.getByText("done")).toBeInTheDocument()
  })
})
