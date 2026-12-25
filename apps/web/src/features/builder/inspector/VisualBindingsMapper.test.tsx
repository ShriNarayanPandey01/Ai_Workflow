import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { NodeManifest } from "@/api/types"
import { VisualBindingsMapper } from "./VisualBindingsMapper"
import type { BindingOptions } from "./bindingOptions"

afterEach(cleanup)

describe("VisualBindingsMapper", () => {
  const sampleOptions: BindingOptions = {
    targets: [
      {
        id: '["prompt","/"]',
        port: "prompt",
        path: "/",
        type: "object",
        required: true,
        schema: { type: "object" },
        label: "input.prompt",
      },
      {
        id: '["prompt","/text"]',
        port: "prompt",
        path: "/text",
        type: "string",
        required: false,
        schema: { type: "string" },
        label: "input.prompt.text",
      },
    ],
    sources: [
      {
        id: '["n1","done","/idea","prompt"]',
        sourceNodeId: "n1",
        sourceNodeLabel: "Stage 1: Idea Loop",
        sourcePort: "done",
        targetPort: "prompt",
        path: "/idea",
        type: "string",
        required: false,
        schema: { type: "string" },
        label: "Stage 1: Idea Loop.output.done.idea",
        sampleValue: "Viral YouTube Idea",
        inferred: true,
      },
    ],
  }

  it("maps an upstream output using the row-based dropdown selector", () => {
    const onChange = vi.fn()

    render(<VisualBindingsMapper options={sampleOptions} bindings={[]} onChange={onChange} />)

    const select = screen.getByLabelText("Map prompt/text")
    fireEvent.change(select, { target: { value: sampleOptions.sources[0].id } })

    expect(onChange).toHaveBeenCalledWith([
      {
        target_port: "prompt",
        target_path: "/text",
        source_node_id: "n1",
        source_port: "done",
        source_path: "/idea",
        origin: "user",
      },
    ])
  })

  it("shows multi-source warnings and fires 1-click Merge and Combine via Prompt actions", () => {
    const onMerge = vi.fn()
    const onPrompt = vi.fn()

    render(
      <VisualBindingsMapper
        options={sampleOptions}
        bindings={[]}
        multiSourceWarnings={[
          {
            portName: "prompt",
            sources: [
              { edgeId: "e1", sourceNodeId: "n1", sourceNodeLabel: "Idea Gen", sourcePort: "response" },
              { edgeId: "e2", sourceNodeId: "n2", sourceNodeLabel: "Research", sourcePort: "response" },
            ],
          },
        ]}
        canCombineWithPrompt
        onCombineWithMerge={onMerge}
        onCombineWithPrompt={onPrompt}
        onChange={vi.fn()}
      />,
    )

    expect(screen.getByText(/last node to finish/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /Insert Merge Step/i }))
    expect(onMerge).toHaveBeenCalledWith("prompt")
    fireEvent.click(screen.getByRole("button", { name: /Combine via Prompt/i }))
    expect(onPrompt).toHaveBeenCalledWith("prompt")
  })

  it("adds a custom named variable mapping on open object ports", () => {
    const onChange = vi.fn()
    const manifest: NodeManifest = {
      type: "ai.prompt-template@1",
      display_name: "Prompt Template",
      description: "",
      category: "ai",
      execution_owner: "execution-engine",
      inputs: [
        {
          name: "prompt",
          direction: "input",
          required: true,
          cardinality: "single",
          schema: { type: "object" },
        },
      ],
      outputs: [],
      config_schema: { type: "object" },
      credential_slots: [],
      resource_slots: [],
      ui: { icon: "file-text", color_token: "ai" },
    }

    render(
      <VisualBindingsMapper
        options={sampleOptions}
        bindings={[]}
        targetManifest={manifest}
        onChange={onChange}
      />,
    )

    fireEvent.change(screen.getByLabelText("Custom variable name for prompt"), {
      target: { value: "topic" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Add variable to prompt" }))

    expect(onChange).toHaveBeenCalledWith([
      {
        target_port: "prompt",
        target_path: "/topic",
        source_node_id: "n1",
        source_port: "done",
        source_path: "/idea",
        origin: "user",
      },
    ])
  })

  it("lists all conflicting bindings on the same target instead of hiding duplicates", () => {
    const onChange = vi.fn()
    const dupA = {
      target_port: "prompt",
      target_path: "/text",
      source_node_id: "n1",
      source_port: "done",
      source_path: "/idea",
      origin: "user" as const,
    }
    const dupB = {
      target_port: "prompt",
      target_path: "/text",
      source_node_id: "n2",
      source_port: "response",
      source_path: "/text",
      origin: "user" as const,
    }

    render(
      <VisualBindingsMapper options={sampleOptions} bindings={[dupA, dupB]} onChange={onChange} />,
    )

    expect(screen.getByText(/2 sources mapped to this same input/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Remove duplicate source 2" }))
    expect(onChange).toHaveBeenCalledWith([dupA])
  })
})
