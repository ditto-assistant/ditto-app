import { describe, expect, it } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  artifactDocumentMetadataForPath,
  editableElementToMarkdown,
  HTML_ARTIFACT_IFRAME_SANDBOX,
  htmlDocumentSourceFromMarkdown,
  htmlPreviewSegmentsFromMarkdown,
  isHtmlArtifact,
  markdownToEditableHtml,
  nextImageEditVersionsForSelection,
  shouldIncludeArtifactInSavedList,
} from "./ArtifactsModal"

const artifact = (
  id: string,
  overrides: Partial<AgentArtifact> = {}
): AgentArtifact => ({
  id,
  userId: "user-1",
  agentId: "agent-1",
  path: `${id}.png`,
  title: id,
  artifactType: "image_generation",
  fileType: "png",
  contentType: "image/png",
  content: "",
  downloadURL: "",
  fileURL: "",
  previewURL: "",
  storageKey: "",
  fileID: "",
  originalFilename: "",
  sourcePairID: "",
  sourceUserContentID: null,
  messageRole: "",
  contentIndex: null,
  metadata: {},
  revision: 1,
  editable: false,
  sizeBytes: 0,
  totalLines: 0,
  createdAt: "",
  updatedAt: "",
  ...overrides,
})

const loadIntoDom = (markdown: string) => {
  const host = document.createElement("div")
  host.innerHTML = markdownToEditableHtml(markdown)
  return host
}

const roundTrip = (markdown: string) =>
  editableElementToMarkdown(loadIntoDom(markdown))

describe("nextImageEditVersionsForSelection", () => {
  it("preserves versions while a selected image edit is still refetching", () => {
    const original = artifact("original")
    const edited = artifact("edited", {
      metadata: { operation: "edit_image", sourceArtifactID: "original" },
    })
    const versions = [original, edited]

    expect(
      nextImageEditVersionsForSelection(versions, "edited-again", null)
    ).toBe(versions)
  })

  it("clears versions once the selected artifact resolves as non-image", () => {
    const versions = [artifact("original")]
    const document = artifact("document", {
      path: "note.md",
      artifactType: "markdown",
      fileType: "markdown",
      contentType: "text/markdown",
      editable: true,
    })

    expect(
      nextImageEditVersionsForSelection(versions, "document", document)
    ).toEqual([])
  })
})

describe("shouldIncludeArtifactInSavedList", () => {
  it("keeps the selected image edit version visible to the saved list", () => {
    const edited = artifact("edited", {
      metadata: { operation: "edit_image", sourceArtifactID: "original" },
    })

    expect(shouldIncludeArtifactInSavedList(edited, "edited")).toBe(true)
  })

  it("hides unselected image edit versions from the saved list", () => {
    const edited = artifact("edited", {
      metadata: { operation: "edit_image", sourceArtifactID: "original" },
    })

    expect(shouldIncludeArtifactInSavedList(edited, "original")).toBe(false)
  })

  it("keeps source image artifacts visible in the saved list", () => {
    expect(shouldIncludeArtifactInSavedList(artifact("original"), null)).toBe(
      true
    )
  })
})

describe("isHtmlArtifact", () => {
  it("detects HTML artifacts by content type, file type, and extension", () => {
    expect(
      isHtmlArtifact(
        artifact("html-content-type", {
          path: "reports/datadog.html",
          contentType: "text/html; charset=utf-8",
          fileType: "unknown",
        })
      )
    ).toBe(true)
    expect(
      isHtmlArtifact(
        artifact("html-file-type", {
          path: "reports/datadog",
          contentType: "",
          fileType: "html",
        })
      )
    ).toBe(true)
    expect(
      isHtmlArtifact(
        artifact("html-extension", {
          path: "reports/datadog.htm",
          contentType: "",
          fileType: "attachment",
        })
      )
    ).toBe(true)
    expect(isHtmlArtifact(artifact("image"))).toBe(false)
  })
})

describe("artifactDocumentMetadataForPath", () => {
  it("treats .html docs as first-class runnable HTML artifacts", () => {
    expect(artifactDocumentMetadataForPath("docs/demo.html")).toEqual({
      artifactType: "html",
      fileType: "html",
      contentType: "text/html; charset=utf-8",
    })
  })

  it("defaults docs without an HTML extension to markdown artifacts", () => {
    expect(artifactDocumentMetadataForPath("docs/notes")).toEqual({
      artifactType: "markdown",
      fileType: "markdown",
      contentType: "text/markdown; charset=utf-8",
    })
  })
})

describe("htmlDocumentSourceFromMarkdown", () => {
  it("extracts a complete fenced HTML document for web preview", () => {
    expect(
      htmlDocumentSourceFromMarkdown(
        [
          "```html",
          "<!DOCTYPE html>",
          '<html lang="en">',
          "<body>Hello</body>",
          "</html>",
          "```",
        ].join("\n")
      )
    ).toContain("<body>Hello</body>")
  })

  it("uses raw HTML documents directly", () => {
    expect(
      htmlDocumentSourceFromMarkdown("<html><body>Direct page</body></html>")
    ).toBe("<html><body>Direct page</body></html>")
  })

  it("does not treat normal markdown with inline HTML as a web page", () => {
    expect(htmlDocumentSourceFromMarkdown("# Title\n\n<div>Note</div>")).toBe(
      ""
    )
  })

  it("extracts fenced HTML blocks for sandboxed web preview", () => {
    expect(
      htmlDocumentSourceFromMarkdown(
        ["```html", "<div>Note</div>", "```"].join("\n")
      )
    ).toBe("<div>Note</div>")
  })

  it("extracts fenced HTML from markdown with a leading heading", () => {
    expect(
      htmlDocumentSourceFromMarkdown(
        [
          "# HTML Hello World",
          "",
          "```html",
          "<!doctype html>",
          '<html lang="en">',
          "  <body>",
          "    <h1>Hello, world!</h1>",
          "  </body>",
          "</html>",
          "```",
        ].join("\n")
      )
    ).toContain("<h1>Hello, world!</h1>")
  })
})

describe("htmlPreviewSegmentsFromMarkdown", () => {
  it("allows generated HTML apps to execute inside the sandboxed iframe", () => {
    expect(HTML_ARTIFACT_IFRAME_SANDBOX.split(/\s+/)).toEqual(
      expect.arrayContaining(["allow-scripts", "allow-forms", "allow-modals"])
    )
    expect(HTML_ARTIFACT_IFRAME_SANDBOX).not.toContain("allow-same-origin")
  })

  it("splits markdown into prose and multiple sandboxed HTML previews", () => {
    const segments = htmlPreviewSegmentsFromMarkdown(
      [
        "# Report",
        "",
        "Intro paragraph.",
        "",
        "```html",
        "<div>Chart A</div>",
        "```",
        "",
        "## Section 2",
        "",
        "```html",
        "<!doctype html>",
        "<html><body><p>Chart B</p></body></html>",
        "```",
        "",
        "Closing notes.",
      ].join("\n")
    )

    expect(segments).toHaveLength(5)
    expect(segments[0]).toEqual({
      type: "markdown",
      content: expect.stringContaining("# Report"),
    })
    expect(segments[1]).toEqual({
      type: "html",
      content: "<div>Chart A</div>",
      fenceSource: expect.stringContaining("```html"),
    })
    expect(segments[2]).toEqual({
      type: "markdown",
      content: expect.stringContaining("## Section 2"),
    })
    expect(segments[3]).toEqual({
      type: "html",
      content: expect.stringContaining("<p>Chart B</p>"),
      fenceSource: expect.stringContaining("```html"),
    })
    expect(segments[4]).toEqual({
      type: "markdown",
      content: expect.stringContaining("Closing notes."),
    })
  })
})

describe("markdownToEditableHtml — blank line handling", () => {
  it("tags each blank source line with data-markdown-blank so CSS can hide it", () => {
    const html = markdownToEditableHtml("A\n\nB")
    expect(html).toContain('<p data-markdown-blank="true">')
    expect(html).toContain("<p>A</p>")
    expect(html).toContain("<p>B</p>")
  })

  it("emits one placeholder per blank source line (multiple consecutive blanks)", () => {
    const html = markdownToEditableHtml("A\n\n\n\nB")
    const matches = html.match(/data-markdown-blank="true"/g) ?? []
    // "A\n\n\n\nB" splits into ["A","","","","B"] → three blank lines.
    expect(matches).toHaveLength(3)
  })

  it("preserves blank lines exactly on round-trip", () => {
    const source = "# Heading\n\nParagraph one\n\n\nParagraph two"
    // Round-trip joins blocks with \n then collapses 3+ newlines to 2.
    // The "\n\n\n" between paragraphs is structurally one blank line in
    // CommonMark, so the canonical form is "\n\n".
    expect(roundTrip(source)).toBe(
      "# Heading\n\nParagraph one\n\nParagraph two"
    )
  })

  it("does not introduce visible empty paragraphs (sanity)", () => {
    const host = loadIntoDom("# H\n\n## H2\n\n- item")
    // Every blank-line placeholder must carry the attribute so the CSS rule
    // .artifact-markdown-preview p[data-markdown-blank]:has(>br:only-child)
    // { display: none } can target it.
    const placeholders = host.querySelectorAll("p[data-markdown-blank]")
    expect(placeholders.length).toBeGreaterThan(0)
    for (const p of Array.from(placeholders)) {
      expect(p.children).toHaveLength(1)
      expect(p.firstElementChild?.tagName).toBe("BR")
    }
  })
})

describe("markdownToEditableHtml — ditto:// link rendering", () => {
  const subjectId = "2fa8613f-4484-4750-a2e1-290e03a6286d"
  const subjectMd = `[**Spark Plan Subject**](ditto://subject/${subjectId})`

  it("renders a ditto subject link as a button with the correct kind, id, and label markup", () => {
    const host = loadIntoDom(`- ${subjectMd}`)
    const button = host.querySelector<HTMLButtonElement>(".subject-link-button")
    expect(button).not.toBeNull()
    expect(button?.dataset.dittoKind).toBe("subject")
    expect(button?.dataset.dittoId).toBe(subjectId)
    expect(button?.dataset.subjectid).toBe(subjectId)
    // contenteditable=false makes the button atomic inside the editor.
    expect(button?.getAttribute("contenteditable")).toBe("false")
    // Inline **bold** inside the label is rendered by renderLinkText.
    expect(button?.querySelector("strong")?.textContent).toBe(
      "Spark Plan Subject"
    )
    // The original markdown is stashed for round-trip.
    expect(button?.dataset.markdownLink).toBe(subjectMd)
  })

  it("renders ditto memory/artifact links with the matching data attribute", () => {
    const memoryId = "abc123"
    const artifactId = "art-456"
    const memHost = loadIntoDom(`[Note](ditto://memory/${memoryId})`)
    const artHost = loadIntoDom(`[Doc](ditto://artifact/${artifactId})`)
    expect(
      memHost.querySelector<HTMLButtonElement>(".memory-link-button")?.dataset
        .pairid
    ).toBe(memoryId)
    expect(
      artHost.querySelector<HTMLButtonElement>(".artifact-link-button")?.dataset
        .artifactid
    ).toBe(artifactId)
  })

  it("renders non-ditto markdown links as <a target=_blank> with the source markdown stashed for round-trip", () => {
    const host = loadIntoDom("[External](https://example.com)")
    const anchor = host.querySelector<HTMLAnchorElement>(
      "a[data-markdown-link]"
    )
    expect(anchor).not.toBeNull()
    expect(anchor?.getAttribute("href")).toBe("https://example.com")
    expect(anchor?.target).toBe("_blank")
    expect(anchor?.getAttribute("rel")).toBe("noopener noreferrer")
    expect(anchor?.getAttribute("contenteditable")).toBe("false")
    expect(anchor?.textContent).toBe("External")
    expect(anchor?.dataset.markdownLink).toBe("[External](https://example.com)")
    // No ditto button wrapper for non-ditto links.
    expect(host.querySelector(".ditto-link-button")).toBeNull()
  })

  it("round-trips a non-ditto link byte-for-byte via data-markdown-link", () => {
    const source =
      "See [the OpenAI page](https://openai.com/index/foo) for details."
    expect(roundTrip(source)).toBe(source)
  })

  it("round-trips ditto links byte-for-byte via data-markdown-link", () => {
    const source = [
      "## Links",
      "",
      `- ${subjectMd}`,
      "- [**Memory Note**](ditto://memory/mem-1)",
      "- [**Artifact Doc**](ditto://artifact/art-1)",
    ].join("\n")
    expect(roundTrip(source)).toBe(source)
  })
})

describe("markdownToEditableHtml — code block handling", () => {
  it("preserves fenced code language and code text on round-trip", () => {
    const source = ["```tsx", "const value = <Thing />", "```"].join("\n")
    const host = loadIntoDom(source)
    const pre = host.querySelector<HTMLPreElement>("pre.editable-code-block")
    const code = host.querySelector("code.language-tsx")

    expect(pre?.dataset.markdownCodeLanguage).toBe("tsx")
    expect(host.querySelector(".code-language-label")?.textContent).toBe("tsx")
    expect(code?.textContent).toBe("const value = <Thing />")
    expect(editableElementToMarkdown(host)).toBe(source)
  })

  it("keeps plain fenced code blocks valid without a language", () => {
    const source = ["```", "plain text", "```"].join("\n")
    const host = loadIntoDom(source)

    expect(
      host.querySelector<HTMLPreElement>("pre")?.dataset.markdownCodeLanguage
    ).toBe(undefined)
    expect(host.querySelector(".code-language-label")?.textContent).toBe("code")
    expect(editableElementToMarkdown(host)).toBe(source)
  })
})

describe("markdownToEditableHtml — styled HTML handling", () => {
  it("renders escaped safe styled HTML instead of leaving literal tags visible", () => {
    const host = loadIntoDom(
      "&lt;div style=&quot;color: #f0d020; font-style: italic;&quot;&gt;&lt;b&gt;Legacy glow&lt;/b&gt;&lt;/div&gt;"
    )
    const block = host.querySelector(".markdown-html-block")

    expect(block?.textContent).toBe("Legacy glow")
    expect(block?.querySelector("b")?.textContent).toBe("Legacy glow")
    expect(block?.getAttribute("style")).toBe(
      "color: #f0d020; font-style: italic"
    )
    const serialized = editableElementToMarkdown(host)
    expect(serialized).toContain("<div")
    expect(serialized).toContain("font-style: italic")
    expect(serialized).toContain("<b>Legacy glow</b>")
    expect(serialized).not.toContain("markdown-html")
  })

  it("keeps safe gradient text styles for editable artifact previews", () => {
    const host = loadIntoDom(
      '<div style="background: linear-gradient(90deg, #f0d020, #0ff); -webkit-background-clip: text; background-clip: text; color: transparent; font-size: 1.2rem; font-weight: bold;">Arcade glow</div>'
    )
    const block = host.querySelector(".markdown-html-block")

    expect(block?.textContent).toBe("Arcade glow")
    expect(block?.getAttribute("style")).toBe(
      "background: linear-gradient(90deg, #f0d020, #0ff); -webkit-background-clip: text; background-clip: text; color: transparent; font-size: 1.2rem; font-weight: bold"
    )
    const serialized = editableElementToMarkdown(host)
    expect(serialized).toContain("<div")
    expect(serialized).toContain("linear-gradient")
    expect(serialized).toContain("background-clip: text")
    expect(serialized).toContain("Arcade glow")
    expect(serialized).not.toContain("markdown-html")
  })
})

describe("markdownToEditableHtml — perf", () => {
  it("loads a large document (~5k lines, mixed structure + ditto links) well under 1s", () => {
    const section = [
      "## Section heading",
      "",
      "Paragraph with **bold** and *italic* and a `code` span.",
      "",
      "- [**Subject Ref**](ditto://subject/uuid-aaaa-bbbb-cccc)",
      "- [**Memory Ref**](ditto://memory/mem-xyz)",
      "- Regular list item",
      "",
      "> Blockquote line.",
      "",
      "---",
      "",
    ].join("\n")
    const source = section.repeat(400) // ~5k lines
    expect(source.split("\n").length).toBeGreaterThan(4000)

    // Warm up V8 once so the assertion measures steady-state parse time
    // rather than first-run JIT + module-load noise.
    markdownToEditableHtml(source)

    const start = performance.now()
    const html = markdownToEditableHtml(source)
    const loadMs = performance.now() - start

    // The parse is linear in source length; the new link regex is bounded
    // and runs once per `[text](href)` match. The threshold catches
    // catastrophic regressions (polynomial passes would push this into
    // multi-second territory on 5k lines) without flaking on slow CI
    // runners — measured ~90ms locally, ~205ms on GitHub Actions linux.
    expect(loadMs).toBeLessThan(1000)
    // Sanity: the output isn't trivially short.
    expect(html.length).toBeGreaterThan(source.length)
  })
})
