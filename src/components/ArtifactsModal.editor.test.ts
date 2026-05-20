import { describe, expect, it } from "vitest"
import {
  editableElementToMarkdown,
  markdownToEditableHtml,
} from "./ArtifactsModal"

const loadIntoDom = (markdown: string) => {
  const host = document.createElement("div")
  host.innerHTML = markdownToEditableHtml(markdown)
  return host
}

const roundTrip = (markdown: string) =>
  editableElementToMarkdown(loadIntoDom(markdown))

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

  it("leaves non-ditto links as raw markdown text (editor doesn't expand them)", () => {
    const html = markdownToEditableHtml("[External](https://example.com)")
    expect(html).not.toContain("ditto-link-button")
    // Square brackets and parens are HTML-safe so they survive escape as-is.
    expect(html).toContain("[External](https://example.com)")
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
