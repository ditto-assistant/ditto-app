/// <reference lib="dom" />
import { createSignal } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"

const fileMetadata = vi.hoisted(() => ({ title: (): string => "photo.png" }))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useAgentArtifactPreview: () => ({
    isSuccess: true,
    get data() {
      return { artifact: { title: fileMetadata.title() } }
    },
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "main" }),
}))
vi.mock("@/components/ArtifactMentionPreview", () => ({
  ArtifactMentionPreview: (props: { id: string }) => (
    <span data-testid="file-preview">{props.id}</span>
  ),
}))
const viewArtifactMock = vi.fn()

vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({
    viewArtifact: viewArtifactMock,
  }),
}))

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
  beforeEach(() => {
    viewArtifactMock.mockClear()
  })
  it("renders fenced code blocks with language labels and copy controls", () => {
    const source = "```tsx\nconst value = 1\n```"

    render(() => <MarkdownRenderer>{source}</MarkdownRenderer>)

    expect(screen.getByText("tsx")).toHaveClass("code-language-label")
    expect(
      screen.getByRole("button", { name: "Copy code to clipboard" })
    ).toBeInTheDocument()
    expect(document.querySelector("code.language-tsx")?.textContent).toBe(
      "const value = 1"
    )
  })

  it("renders blockquotes with a copy button carrying the quote's plain text", () => {
    const source = "> **Bold** quote line\n> second line"

    render(() => <MarkdownRenderer>{source}</MarkdownRenderer>)

    const button = screen.getByRole("button", {
      name: "Copy quote to clipboard",
    })
    expect(button).toHaveClass("quote-copy-button")
    // data-code holds rendered plain text, not raw markdown
    expect(button.dataset.code).toBe("Bold quote line\nsecond line")
    expect(
      document.querySelector(".blockquote-wrapper > blockquote")
    ).toBeInTheDocument()
  })

  it("renders app and MCP mentions with readable labels and icons", () => {
    render(() => (
      <MarkdownRenderer>
        {"Use @app:notion with @mcp:linear-tools-a1b2c3d4"}
      </MarkdownRenderer>
    ))

    expect(screen.getByLabelText("App: Notion")).toHaveClass(
      "integration-mention-app"
    )
    expect(screen.getByLabelText("MCP server: Linear Tools")).toHaveClass(
      "integration-mention-mcp"
    )
    expect(
      screen.getByLabelText("App: Notion").querySelector("svg")
    ).toBeInTheDocument()
  })

  it("renders persisted repo mentions as compact GitHub links", () => {
    render(() => (
      <MarkdownRenderer>
        {"Review @repo:ditto-assistant/landing-astro"}
      </MarkdownRenderer>
    ))

    const mention = screen.getByLabelText(
      "GitHub repository: ditto-assistant/landing-astro"
    )
    expect(mention).toHaveTextContent("ditto-assistant/landing-astro")
    expect(mention).toHaveAttribute(
      "href",
      "https://github.com/ditto-assistant/landing-astro"
    )
    expect(mention).not.toHaveTextContent("@repo:")
  })

  it("uses a bundled brand icon for common Google app mentions", () => {
    render(() => (
      <MarkdownRenderer>{"Check @app:googlecalendar"}</MarkdownRenderer>
    ))

    const mention = screen.getByLabelText("App: Google Calendar")
    expect(mention).toHaveTextContent("Google Calendar")
    expect(mention.querySelector("svg")).toBeInTheDocument()
    expect(mention.querySelector("img")).not.toBeInTheDocument()
  })

  it("uses the same bundled LinkedIn icon as the composer", () => {
    render(() => <MarkdownRenderer>{"Search @app:linkedin"}</MarkdownRenderer>)

    const mention = screen.getByLabelText("App: LinkedIn")
    expect(mention).toHaveTextContent("LinkedIn")
    expect(
      mention.querySelector('svg rect[fill="#0A66C2"]')
    ).toBeInTheDocument()
  })

  it("copies multi-paragraph quotes with paragraph breaks preserved", () => {
    const source = "> First paragraph\n>\n> Second paragraph"

    render(() => <MarkdownRenderer>{source}</MarkdownRenderer>)

    const button = screen.getByRole("button", {
      name: "Copy quote to clipboard",
    })
    expect(button.dataset.code).toBe("First paragraph\n\nSecond paragraph")
  })

  it("nests blockquote copy buttons per quote level", () => {
    const source = "> outer quote\n>\n> > inner quote"

    render(() => <MarkdownRenderer>{source}</MarkdownRenderer>)

    const buttons = screen.getAllByRole("button", {
      name: "Copy quote to clipboard",
    })
    // Outer button copies the whole quote including the nested one; the
    // nested button exists in markup but is hidden by CSS.
    expect(buttons[0].dataset.code).toContain("outer quote")
    expect(buttons[0].dataset.code).toContain("inner quote")
  })

  it("renders escaped safe styled HTML in markdown artifacts", () => {
    const source =
      "&lt;div style=&quot;color: #f0d020; font-style: italic;&quot;&gt;Legacy glow&lt;/div&gt;"

    render(() => <MarkdownRenderer>{source}</MarkdownRenderer>)

    const styledBlock = screen.getByText("Legacy glow")
    expect(styledBlock.tagName).toBe("DIV")
    expect(styledBlock).toHaveClass("markdown-html-block")
    expect(styledBlock).toHaveStyle({
      color: "#f0d020",
      "font-style": "italic",
    })
  })

  it("keeps safe gradient text styles and strips unsafe attributes", () => {
    const source =
      "&lt;span onclick=&quot;alert(1)&quot; style=&quot;background: linear-gradient(90deg, #f00, #0ff); -webkit-background-clip: text; background-clip: text; color: transparent; font-weight: bold;&quot;&gt;Styled text&lt;/span&gt;"

    render(() => <MarkdownRenderer>{source}</MarkdownRenderer>)

    const styledText = screen.getByText("Styled text")
    expect(styledText).toHaveClass("markdown-html-inline")
    expect(styledText).not.toHaveAttribute("onclick")
    expect(styledText.getAttribute("style")).toBe(
      "background: linear-gradient(90deg, #f00, #0ff); -webkit-background-clip: text; background-clip: text; color: transparent; font-weight: bold"
    )
  })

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

  it("renders artifact links from Ditto protocol URLs", () => {
    render(() => (
      <MarkdownRenderer>
        {"[**Finals** plan](ditto://artifact/main/artifact-study-plan)"}
      </MarkdownRenderer>
    ))

    const button = screen.getByRole("button", {
      name: "Open artifact: Finals plan",
    })

    expect(button).toHaveAttribute("data-artifactid", "artifact-study-plan")
    expect(button).toHaveAttribute("data-agentid", "main")
    expect(button.querySelector("strong")?.textContent).toBe("Finals")
  })

  it("opens nested artifact link content in the artifact viewer", () => {
    render(() => (
      <MarkdownRenderer>
        {"[**Study** plan](ditto://artifact/main/artifact-study-plan)"}
      </MarkdownRenderer>
    ))

    const button = screen.getByRole("button", {
      name: "Open artifact: Study plan",
    })

    fireEvent.click(button.querySelector("strong")!)

    expect(viewArtifactMock).toHaveBeenCalledTimes(1)
    expect(viewArtifactMock).toHaveBeenCalledWith("artifact-study-plan", "main")
  })

  it("opens the artifact viewer without an agent id for single-segment URLs", () => {
    render(() => (
      <MarkdownRenderer>
        {"[Note](ditto://artifact/artifact-note)"}
      </MarkdownRenderer>
    ))

    const button = screen.getByRole("button", {
      name: "Open artifact: Note",
    })

    fireEvent.click(button)

    expect(viewArtifactMock).toHaveBeenCalledTimes(1)
    expect(viewArtifactMock).toHaveBeenCalledWith("artifact-note")
  })

  it("keeps ordinary external links as secure new-tab anchors", () => {
    render(() => (
      <MarkdownRenderer>{"[Ditto](https://www.heyditto.ai/)"}</MarkdownRenderer>
    ))

    const link = screen.getByRole("link", { name: "Ditto" })
    expect(link).toHaveAttribute("href", "https://www.heyditto.ai/")
    expect(link).toHaveAttribute("target", "_blank")
    expect(link).toHaveAttribute("rel", "noopener noreferrer")
    expect(viewArtifactMock).not.toHaveBeenCalled()
  })

  it("blurs Ditto protocol artifact links before opening side panels", () => {
    render(() => (
      <MarkdownRenderer>
        {"[QA artifact](ditto://artifact/main/qa-artifact)"}
      </MarkdownRenderer>
    ))

    const button = screen.getByRole("button", {
      name: "Open artifact: QA artifact",
    })

    button.focus()
    expect(document.activeElement).toBe(button)

    fireEvent.click(button)

    expect(document.activeElement).not.toBe(button)
  })

  it("renders triple-slash Ditto links for compatibility", () => {
    render(() => (
      <MarkdownRenderer>
        {"[Memory](ditto:///memory/pair-music-recommendation)"}
      </MarkdownRenderer>
    ))

    const button = screen.getByRole("button", {
      name: "View memory: Memory",
    })

    expect(button).toHaveAttribute("data-pairid", "pair-music-recommendation")
  })

  it("renders javascript: links as plain text, not live anchors", () => {
    render(() => (
      <MarkdownRenderer>
        {"[open **me**](javascript:alert(1))"}
      </MarkdownRenderer>
    ))

    expect(screen.queryByRole("link")).not.toBeInTheDocument()
    expect(document.querySelector("a")).toBeNull()
    // The link text still renders (with emphasis), just not as a link.
    expect(screen.getByText("me").tagName).toBe("STRONG")
  })

  it("rejects data:, vbscript:, and mixed-case javascript: schemes", () => {
    const source = [
      "[d](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
      "[v](vbscript:msgbox)",
      "[j](JaVaScRiPt:alert(1))",
    ].join("\n\n")

    render(() => <MarkdownRenderer>{source}</MarkdownRenderer>)

    expect(document.querySelector("a")).toBeNull()
    expect(screen.getByText("d")).toBeInTheDocument()
    expect(screen.getByText("v")).toBeInTheDocument()
    expect(screen.getByText("j")).toBeInTheDocument()
  })

  it("keeps mailto: and relative links as anchors", () => {
    const source = "[mail](mailto:hi@heyditto.ai) and [rel](/settings)"

    render(() => <MarkdownRenderer>{source}</MarkdownRenderer>)

    expect(screen.getByRole("link", { name: "mail" })).toHaveAttribute(
      "href",
      "mailto:hi@heyditto.ai"
    )
    expect(screen.getByRole("link", { name: "rel" })).toHaveAttribute(
      "href",
      "/settings"
    )
  })

  it("drops images with non-http(s) sources, keeping the alt text", () => {
    render(() => (
      <MarkdownRenderer>{"![evil alt](javascript:alert(1))"}</MarkdownRenderer>
    ))

    expect(document.querySelector("img")).toBeNull()
    expect(screen.getByText("evil alt")).toBeInTheDocument()
  })

  it("keeps https images rendering normally", () => {
    render(() => (
      <MarkdownRenderer>
        {"![ok](https://cdn.heyditto.ai/pic.png)"}
      </MarkdownRenderer>
    ))

    const img = document.querySelector("img.markdown-image")
    expect(img).toHaveAttribute("src", "https://cdn.heyditto.ai/pic.png")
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

it("opens serialized file mentions by their stable ID and provides a preview", () => {
  const id = "12345678-1234-1234-1234-123456789abc"
  render(() => (
    <MarkdownRenderer>{`@file:photo-png--${id} what is this?`}</MarkdownRenderer>
  ))
  fireEvent.click(
    screen.getByRole("button", { name: /Open artifact: photo.png/ })
  )
  expect(viewArtifactMock).toHaveBeenCalledWith(id)
  expect(screen.getByTestId("file-preview")).toHaveTextContent(id)
})
it("does not resolve file-like text inside a code fence", () => {
  render(() => (
    <MarkdownRenderer>
      {"```text\n@file:photo--12345678-1234-1234-1234-123456789abc\n```"}
    </MarkdownRenderer>
  ))
  expect(screen.queryByTestId("file-preview")).not.toBeInTheDocument()
})

it("updates old path mentions after a rename without replacing the inline button", async () => {
  const [title, setTitle] = createSignal("emission-distribution.png")
  fileMetadata.title = title
  const id = "12345678-1234-1234-1234-123456789abc"
  const [message, setMessage] = createSignal(
    `@file:messages-dfda0847-c34-input-1-pasted-image--${id} thoughts?`
  )
  const { container } = render(() => (
    <MarkdownRenderer>{message()}</MarkdownRenderer>
  ))
  const button = screen.getByRole("button", {
    name: "Open artifact: emission-distribution.png",
  })
  expect(button).not.toHaveTextContent("messages")
  setTitle("<" + "b>Renamed</b>.png")
  expect(button).toHaveTextContent("<" + "b>Renamed</b>.png")
  expect(button.querySelector("b")).toBeNull()
  expect(container.querySelector("[data-context-file-id]")).toBe(button)
  setMessage(`${message()} More text`)
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Open artifact: " + title() })
    ).toBeInTheDocument()
  )
  fileMetadata.title = () => "photo.png"
})
