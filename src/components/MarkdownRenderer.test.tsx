/// <reference lib="dom" />
import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({
    viewMemory: vi.fn(),
  }),
}))

vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({
    viewSubjectById: vi.fn(),
  }),
}))

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light" },
  triggerHaptic: vi.fn(),
}))

import MarkdownRenderer, {
  getAccessibleLinkText,
  renderLinkText,
} from "./MarkdownRenderer"

describe("MarkdownRenderer link text formatting", () => {
  it("renders bold and italic markup inside custom memory links", () => {
    render(() => (
      <MarkdownRenderer>
        {"[**Important** *memory*](ditto://memory/pair-123)"}
      </MarkdownRenderer>
    ))

    const button = screen.getByRole("button", {
      name: "View memory: Important memory",
    })

    expect(button.querySelector("strong")?.textContent).toBe("Important")
    expect(button.querySelector("em")?.textContent).toBe("memory")
    expect(button.textContent).toContain("Important")
    expect(button.textContent).toContain("memory")
  })

  it("renders underline markup inside custom memory links", () => {
    const underlinedMemoryLink =
      "[" + "<u>Underlined memory</u>" + "](ditto://memory/pair-underline)"

    render(() => <MarkdownRenderer>{underlinedMemoryLink}</MarkdownRenderer>)

    const button = screen.getByRole("button", {
      name: "View memory: Underlined memory",
    })

    expect(button.querySelector("u")?.textContent).toBe("Underlined memory")
  })

  it("renders bold and italic markup inside custom subject links", () => {
    render(() => (
      <MarkdownRenderer>
        {"[**Core** *subject*](ditto://subject/subj-123)"}
      </MarkdownRenderer>
    ))

    const button = screen.getByRole("button", {
      name: "View subject: Core subject",
    })

    expect(button.querySelector("strong")?.textContent).toBe("Core")
    expect(button.querySelector("em")?.textContent).toBe("subject")
  })

  it("renders nested underline markup inside custom subject links", () => {
    const underlinedSubjectLink =
      "[" +
      "<u>**Bolded and Underlined Subject Link**</u>" +
      "](ditto://subject/subj-underline)"

    render(() => <MarkdownRenderer>{underlinedSubjectLink}</MarkdownRenderer>)

    const button = screen.getByRole("button", {
      name: "View subject: Bolded and Underlined Subject Link",
    })

    expect(button.querySelector("u strong")?.textContent).toBe(
      "Bolded and Underlined Subject Link"
    )
  })

  it("only preserves safe inline emphasis tags in link text", () => {
    const unsafeLinkText =
      "**Bold** " + "<script>alert(1)</script> " + "[nested](https://x.test)"
    const renderedLinkText = renderLinkText(unsafeLinkText)

    expect(renderedLinkText).toContain("<strong>Bold</strong>")
    expect(renderedLinkText).toContain("nested")
    expect(renderedLinkText).not.toContain("script")
    expect(renderLinkText("<u>Underline</u>")).toBe("<u>Underline</u>")
    expect(getAccessibleLinkText("**Bold** *Italic*")).toBe("Bold Italic")
  })
})
