import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { RichOutputViewer } from "./RichOutputViewer"

afterEach(cleanup)

describe("RichOutputViewer", () => {
  it("renders empty placeholder when value is null or undefined", () => {
    render(<RichOutputViewer value={undefined} emptyText="Nothing yet." />)
    expect(screen.getByText("Nothing yet.")).toBeInTheDocument()
  })

  it("renders Markdown-lite headings, bullets, and inline formatting safely", () => {
    const script = "# Video Title\n\n- **Hook**: Start fast\n- `cut 1`\n\n<script>alert(1)</script>"
    const { container } = render(<RichOutputViewer value={{ text: script }} />)

    expect(screen.getByText("Video Title").tagName).toBe("H3")
    expect(screen.getByText("Hook").tagName).toBe("STRONG")
    expect(screen.getByText("cut 1").tagName).toBe("CODE")
    expect(container.querySelector("script")).toBeNull()
  })

  it("renders image storyboard grid and opens lightbox on click", () => {
    render(
      <RichOutputViewer
        value={{
          successes: [
            { url: "https://example.com/frame1.png", prompt: "Opening aerial shot" },
            { data_url: "data:image/png;base64,AAAA", prompt: "Hero close-up" },
          ],
        }}
      />,
    )

    expect(screen.getByAltText("Opening aerial shot")).toBeInTheDocument()
    expect(screen.getByAltText("Hero close-up")).toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Zoom image 1" }))
    expect(screen.getByRole("dialog")).toBeInTheDocument()
  })
})
