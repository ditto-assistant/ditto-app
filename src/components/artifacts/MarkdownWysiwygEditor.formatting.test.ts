import { describe, expect, it, vi } from "vitest"
import DOMPurify from "dompurify"
import {
  editableElementToMarkdown,
  markdownToEditableHtml,
  normalizeEditableMarkdownDOM,
} from "./MarkdownWysiwygEditor"
import {
  editorFontFamilyCSS,
  editorTableHTML,
  moveEditorTableCell,
  normalizeNativeFontElements,
} from "./markdownEditorFormatting"

vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: vi.fn() }),
}))
vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({ viewSubjectById: vi.fn() }),
}))
// Round-trips feed editable DOM text back through markdown→HTML. Sanitize
// before assigning to innerHTML so DOM text is never reinterpreted raw
// (CodeQL js/xss-through-dom). Keep legacy <font> fixtures the suite still
// exercises; production paste uses the same DOMPurify profile.
const host = (html: string) => {
  const root = document.createElement("div")
  root.innerHTML = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    ADD_TAGS: ["font"],
    ADD_ATTR: ["target", "contenteditable", "face", "size", "color"],
  })
  return root
}
const roundtrip = (root: HTMLElement) => {
  const source = editableElementToMarkdown(root)
  const restored = host(markdownToEditableHtml(source))
  return { source, restored }
}

describe("document formatting persistence", () => {
  it("preserves adjacent standard Markdown paragraphs through repeated saving", () => {
    let root = host(markdownToEditableHtml("Alpha\n\nBeta\n\n> # Heading"))
    expect(root.querySelectorAll(":scope > p")).toHaveLength(2)
    for (let pass = 0; pass < 3; pass++) {
      const { source, restored } = roundtrip(root)
      expect(source).toContain("Alpha\n\nBeta")
      expect(
        Array.from(
          restored.querySelectorAll(":scope > p"),
          (p) => p.textContent
        )
      ).toEqual(["Alpha", "Beta"])
      expect(restored.querySelector("blockquote h1")?.textContent).toBe(
        "Heading"
      )
      root = restored
    }
    expect(editableElementToMarkdown(host("<p>Alpha</p><p>Beta</p>"))).toBe(
      "Alpha\nBeta"
    )
  })

  it("keeps literal entity text through unrelated edits and repeated V1 saves", () => {
    const literal = "Use &amp;lt;b&amp;gt; tags"
    let root = host(markdownToEditableHtml(`${literal}\n\nEdit me`))
    const editParagraph = Array.from(root.querySelectorAll("p")).find(
      (paragraph) => paragraph.textContent === "Edit me"
    )
    expect(editParagraph).toBeDefined()
    editParagraph!.textContent = "Edit me ok"

    for (let pass = 0; pass < 3; pass += 1) {
      const { source, restored } = roundtrip(root)
      expect(source).toContain(literal)
      expect(source).toContain("Edit me ok")
      root = restored
    }
  })

  it.each(["> note", "- item", "+ item", "1. foo", "7) bar", "---"])(
    "preserves literal structural text %s in standard Markdown paragraphs",
    (text) => {
      let root = host(markdownToEditableHtml("Original\n\n> # Heading"))
      const paragraph = root.querySelector("p")!
      expect(paragraph.hasAttribute("data-markdown-standard")).toBe(true)
      paragraph.textContent = text
      for (let pass = 0; pass < 3; pass++) {
        const { restored } = roundtrip(root)
        expect(restored.firstElementChild?.tagName).toBe("P")
        expect(restored.firstElementChild?.textContent).toBe(text)
        expect(restored.querySelectorAll("ul,ol,hr")).toHaveLength(0)
        expect(restored.querySelectorAll("blockquote")).toHaveLength(1)
        root = restored
      }
    }
  )

  it("keeps Ditto's font in-app and supplies portable fallbacks to other editors", () => {
    expect(editorFontFamilyCSS("Ditto Brand Local")).toBe(
      '"Ditto Brand Local", Arial, sans-serif'
    )
    expect(editorFontFamilyCSS("Arial")).toBe("Arial")
  })

  it("normalizes native fonts on a clone and retains nested emphasis", () => {
    const root = host(
      '<p><font face="Georgia" size="5"><strong><u>Launch notes</u></strong></font></p>'
    )
    const { source, restored } = roundtrip(root)
    expect(root.querySelector("font")).not.toBeNull()
    expect(source).not.toContain("<font")
    expect(restored.querySelector("span")?.style.fontFamily).toBe("Georgia")
    expect(restored.querySelector("span")?.style.fontSize).toBe("24px")
    expect(restored.querySelector("strong u")?.textContent).toBe("Launch notes")
  })
  it("retains heading semantics, alignment, font and safe link children", () => {
    const root = host(
      '<h2 style="text-align:center;font-family:Georgia"><a href="https://example.com/notes">Launch</a> <del>draft</del></h2>'
    )
    const { restored } = roundtrip(root)
    expect(restored.querySelector("h2")?.style.textAlign).toBe("center")
    expect(restored.querySelector("h2")?.style.fontFamily).toBe("Georgia")
    expect(restored.querySelector("a")?.href).toBe("https://example.com/notes")
    expect(restored.querySelector("del,s,strike")?.textContent).toBe("draft")
  })
  it("retains inline font formatting and checked state in task lists", () => {
    const root = host(markdownToEditableHtml("- [x] Finished\n- [ ] Next"))
    root
      .querySelector("li")!
      .append(
        host('<font face="Courier New" size="4"> formatted</font>').firstChild!
      )
    const { source, restored } = roundtrip(root)
    expect(source).toContain("- [x]")
    expect(source).toContain("- [ ] Next")
    expect(restored.querySelector<HTMLInputElement>("input")?.checked).toBe(
      true
    )
    expect(restored.querySelector("span")?.style.fontFamily).toBe(
      '"Courier New"'
    )
    expect(restored.querySelector("span")?.style.fontSize).toBe("18px")
  })
  it("preserves original image identity and text adjacent to a formatted image block", () => {
    const root = host(
      markdownToEditableHtml(
        'Before\n![Chart](ditto://artifact/agent-1/image-1 "Original")\nAfter'
      )
    )
    root.querySelector("p")!.style.fontFamily = "Georgia"
    const image = root.querySelector("img")!
    image.src = "blob:hydrated-preview"
    const wrapper = document.createElement("div")
    wrapper.style.textAlign = "center"
    wrapper.append(...Array.from(root.childNodes))
    root.append(wrapper)
    const { source, restored } = roundtrip(root)
    expect(source).toContain(
      '![Chart](ditto://artifact/agent-1/image-1 "Original")'
    )
    expect(source).not.toContain("blob:")
    expect(restored.textContent).toContain("Before")
    expect(restored.textContent).toContain("After")
    expect(restored.querySelector("img")?.dataset.markdownSrc).toBe(
      "ditto://artifact/agent-1/image-1"
    )
  })
  it("keeps an inline image after another paragraph is edited and reopened", () => {
    const image = "![alt text](https://example.com/logo.png)"
    const root = host(markdownToEditableHtml(`Logo ${image} here\n\nEdit me`))
    const secondParagraph = Array.from(root.querySelectorAll("p")).find(
      (paragraph) => paragraph.textContent === "Edit me"
    )
    expect(secondParagraph).toBeDefined()
    secondParagraph!.textContent = "Edit me ok"

    const saved = editableElementToMarkdown(root)
    expect(saved).toContain(`Logo ${image} here`)
    expect(saved).not.toContain(String.raw`\![alt text]`)
    expect(saved).toContain("Edit me ok")

    const reopened = host(markdownToEditableHtml(saved))
    expect(editableElementToMarkdown(reopened)).toContain(`Logo ${image} here`)
  })
  it.each([
    "Fish &amp; chips",
    "~~~\ncode\n~~~",
    "+ item",
    "Hard  \nbreak",
    "Title\nstill title\n=====",
    "Escaped \\# text",
  ])("keeps an outside image next to %j", (other) => {
    const image = "![Chart](https://example.com/chart.png)"
    const root = host(markdownToEditableHtml(`${other}\n\n${image}`))
    expect(root.querySelector("img")?.hasAttribute("src") ?? false).toBe(false)
    expect(editableElementToMarkdown(root)).toContain(image)
  })
  it("retains Ditto kind, id and agent through styled serialization and repeated reopening", () => {
    let root = host(
      markdownToEditableHtml(
        "See [Report](ditto://artifact/agent-1/artifact-1) and [Note](ditto://memory/memory-1)"
      )
    )
    root.querySelector("p")!.style.fontFamily = "Georgia"
    for (let pass = 0; pass < 2; pass++) {
      const { source, restored } = roundtrip(root)
      expect(source).toContain('href="ditto://artifact/agent-1/artifact-1"')
      expect(source).not.toContain("<button")
      const artifact = restored.querySelector<HTMLElement>(
        '[data-ditto-kind="artifact"]'
      )
      expect(artifact?.dataset.dittoId).toBe("artifact-1")
      expect(artifact?.dataset.agentid).toBe("agent-1")
      expect(
        restored.querySelector<HTMLElement>('[data-ditto-kind="memory"]')
          ?.dataset.dittoId
      ).toBe("memory-1")
      root = restored
    }
  })
  it("preserves styled table cells and ordinary Markdown tables", () => {
    const markdown = "| Name | Status |\n| --- | --- |\n| Launch | Ready |"
    const root = host(markdownToEditableHtml(markdown))
    expect(editableElementToMarkdown(root)).toBe(markdown)
    root.querySelector("td")!.style.fontSize = "32px"
    const { restored } = roundtrip(root)
    expect(restored.querySelectorAll("th")).toHaveLength(2)
    expect(restored.querySelectorAll("td")).toHaveLength(2)
    expect(restored.querySelector("td")?.style.fontSize).toBe("32px")
  })
  it.each(["~~~", "~~literal~~", "<span>literal</span>"])(
    "preserves standard Markdown literal %s and the following paragraph",
    (literal) => {
      let root = host(
        markdownToEditableHtml("Original\n\nFollowing paragraph\n\n> # Heading")
      )
      root.querySelector("p")!.textContent = literal
      for (let round = 0; round < 3; round += 1) {
        const { restored } = roundtrip(root)
        expect(restored.querySelector("p")?.textContent).toBe(literal)
        expect(restored.querySelectorAll("p")[1]?.textContent).toBe(
          "Following paragraph"
        )
        expect(restored.querySelector("pre,del,s,strike")).toBeNull()
        expect(restored.querySelectorAll("blockquote")).toHaveLength(1)
        root = restored
      }
    }
  )
  it("preserves a standard Markdown literal setext underline within a paragraph", () => {
    let root = host(
      markdownToEditableHtml("Original\n\nFollowing paragraph\n\n> # Heading")
    )
    root.querySelector("p")!.innerHTML = "Title<br>==="
    for (let round = 0; round < 3; round += 1) {
      const { restored } = roundtrip(root)
      expect(restored.querySelector("p")?.textContent?.replace(/\s/g, "")).toBe(
        "Title==="
      )
      expect(restored.querySelectorAll("p")[1]?.textContent).toBe(
        "Following paragraph"
      )
      expect(restored.querySelectorAll("h1")).toHaveLength(1)
      expect(restored.querySelector("blockquote h1")?.textContent).toBe(
        "Heading"
      )
      root = restored
    }
  })
  it.each([false, true])(
    "escapes standard Markdown link labels once with normalization=%s",
    (normalize) => {
      for (const fixture of [
        {
          markdown: "[release (v2)](https://example.com)",
          text: "release (v2)",
          strong: false,
        },
        {
          markdown: String.raw`[**release** \[draft\] \\ path](https://example.com)`,
          text: String.raw`release [draft] \ path`,
          strong: true,
        },
      ]) {
        let root = host(
          markdownToEditableHtml(`${fixture.markdown}\n\n> # Heading`)
        )
        expect(
          root.querySelector("a")?.hasAttribute("data-markdown-link")
        ).toBe(false)
        for (let round = 0; round < 3; round += 1) {
          if (normalize) normalizeEditableMarkdownDOM(root)
          const { restored } = roundtrip(root)
          expect(restored.querySelector("a")?.textContent).toBe(fixture.text)
          expect(restored.querySelector("a")?.getAttribute("href")).toBe(
            "https://example.com"
          )
          expect(!!restored.querySelector("a strong")).toBe(fixture.strong)
          expect(restored.querySelector("blockquote h1")?.textContent).toBe(
            "Heading"
          )
          root = restored
        }
      }
    }
  )
  it.each(["", "\n\n> # Heading"])(
    "keeps a typed exclamation mark before a link as text after saving%s",
    (suffix) => {
      let root = host(
        markdownToEditableHtml(`[Launch](https://example.com)${suffix}`)
      )
      root.querySelector("a")!.before(document.createTextNode("!"))

      for (let round = 0; round < 3; round += 1) {
        const { source, restored } = roundtrip(root)
        expect(source).toContain(String.raw`\![Launch](https://example.com)`)
        expect(restored.querySelector("a")?.textContent).toBe("Launch")
        expect(restored.querySelector("img")).toBeNull()
        expect(restored.querySelector("p")?.textContent).toBe("!Launch")
        root = restored
      }
    }
  )
  it("keeps standalone ordered-list parenthesis markers through saving", () => {
    const markdown = "1) First\n2) Second"
    let root = host(markdownToEditableHtml(markdown))

    for (let round = 0; round < 3; round += 1) {
      const { source, restored } = roundtrip(root)
      expect(source).toBe(markdown)
      expect(restored.querySelectorAll("ol li")).toHaveLength(2)
      root = restored
    }
  })
  it.each(["+ First\n\n- Second", "1) First\n\n1. Second"])(
    "preserves each adjacent list marker through saving: %s",
    (markdown) => {
      let root = host(markdownToEditableHtml(markdown))
      for (let round = 0; round < 3; round += 1) {
        const { source, restored } = roundtrip(root)
        expect(source).toBe(markdown)
        root = restored
      }
    }
  )
  it("preserves a literal backslash before an exclamation and link", () => {
    let root = host(markdownToEditableHtml("[Launch](https://example.com)"))
    root.querySelector("a")!.before(document.createTextNode(String.raw`\!`))

    for (let round = 0; round < 3; round += 1) {
      const { source, restored } = roundtrip(root)
      expect(source).toBe(String.raw`\\\![Launch](https://example.com)`)
      expect(restored.querySelector("p")?.textContent).toBe(
        String.raw`\!Launch`
      )
      expect(restored.querySelector("a")?.textContent).toBe("Launch")
      expect(restored.querySelector("img")).toBeNull()
      root = restored
    }
  })
  it("keeps code literal, strike semantic and removes unsafe HTML attributes", () => {
    const markdown = "~~Old~~\n```ts\nconst value = `<span>literal</span>`\n```"
    const root = host(markdownToEditableHtml(markdown))
    const { source } = roundtrip(root)
    expect(source).toBe(markdown)
    const unsafe = host(
      '<p style="font-family:Georgia;position:fixed" onclick="alert(1)">Safe <a href="javascript:alert(1)">label</a><script>bad()</script></p>'
    )
    // Sink sanitization must drop executable markup before any round-trip.
    expect(unsafe.querySelector("script")).toBeNull()
    expect(unsafe.querySelector("[onclick]")).toBeNull()
    const saved = roundtrip(unsafe)
    expect(saved.source).not.toMatch(/onclick|position|javascript|<script/)
    expect(saved.restored.querySelector("p")?.style.fontFamily).toBe("Georgia")
  })
  it("balances nested same-name allowlisted tags without dynamic RegExp tags", () => {
    const nested =
      '<p><span style="font-family:Georgia"><span style="font-size:18px">Nested</span> outer</span></p>'
    let root = host(nested)
    for (let pass = 0; pass < 3; pass += 1) {
      const { source, restored } = roundtrip(root)
      expect(source).toContain("Nested")
      expect(source).toContain("outer")
      expect(restored.querySelectorAll("span").length).toBeGreaterThanOrEqual(1)
      expect(restored.textContent).toContain("Nested")
      expect(restored.textContent).toContain("outer")
      root = restored
    }
  })
  it.each([
    [2, 1],
    [3, 2],
    [20, 8],
  ])(
    "inserts a %i by %i table that survives save and reload",
    (rows, columns) => {
      const { restored } = roundtrip(host(editorTableHTML(rows, columns)!))
      expect(restored.querySelectorAll("tr")).toHaveLength(rows)
      expect(restored.querySelectorAll("th,td")).toHaveLength(rows * columns)
    }
  )
  it("rejects unbounded or fractional table dimensions", () => {
    for (const [rows, columns] of [
      [0, 2],
      [21, 2],
      [3, 9],
      [2.5, 2],
      [2, 0],
    ])
      expect(editorTableHTML(rows, columns)).toBeNull()
  })
  it("tabs between existing table cells and leaves boundary navigation to the browser", () => {
    const root = host(editorTableHTML(2, 2)!)
    document.body.append(root)
    try {
      const cells = root.querySelectorAll("th,td")
      const range = document.createRange()
      range.selectNodeContents(cells[0])
      range.collapse(true)
      const selection = window.getSelection()!
      selection.removeAllRanges()
      selection.addRange(range)
      expect(moveEditorTableCell(root, true)).toBe(false)
      expect(moveEditorTableCell(root, false)).toBe(true)
      expect(selection.anchorNode).toBe(cells[1])
      expect(moveEditorTableCell(root, true)).toBe(true)
      expect(selection.anchorNode).toBe(cells[0])
    } finally {
      root.remove()
      window.getSelection()?.removeAllRanges()
    }
  })
})

it("preserves fallback families and quoted commas when normalizing numeric font stacks", () => {
  expect(editorFontFamilyCSS("Source Serif 4, serif")).toBe(
    '"Source Serif 4", serif'
  )
  expect(editorFontFamilyCSS('"Family, Version 2", sans-serif')).toBe(
    '"Family, Version 2", sans-serif'
  )
  expect(editorFontFamilyCSS("Ditto Brand Local")).toBe(
    '"Ditto Brand Local", Arial, sans-serif'
  )
  const root = host('<font face="Source Serif 4, serif">Text</font>')
  normalizeNativeFontElements(root)
  expect(root.querySelector("span")?.style.fontFamily).toBe(
    '"Source Serif 4", serif'
  )
  expect(root.textContent).toBe("Text")
})

describe("compound Markdown soft endings between inline marks", () => {
  it.each([
    ["> # Heading\n> *foo*\n> *bar*", "foo bar", "em"],
    ["&#65; **foo**\n**bar**", "A foo bar", "strong"],
  ])("preserves exact inline whitespace in %s", (source, expected, mark) => {
    let root = host(markdownToEditableHtml(source))
    for (let cycle = 0; cycle < 3; cycle += 1) {
      expect(root.querySelector("p")?.textContent).toBe(expected)
      expect(root.querySelectorAll(mark)).toHaveLength(2)
      const serialized = editableElementToMarkdown(root)
      root = host(markdownToEditableHtml(serialized))
    }
  })
})

it("preserves standard heading hard breaks after repeated saving", () => {
  let root = host('<h2 data-markdown-standard="true">First<br>Second</h2>')
  for (let pass = 0; pass < 3; pass++) {
    const { source, restored } = roundtrip(root)
    expect(source).toContain("First<br>Second")
    expect(restored.querySelector("h2 br")).not.toBeNull()
    expect(restored.querySelector("h2")?.textContent).toBe("FirstSecond")
    root = restored
  }
})
it("keeps standard adjacent lists separated by exactly one blank line", () => {
  const root = host(
    '<ul data-markdown-standard="true"><li>First</li></ul><ol data-markdown-standard="true"><li>Second</li></ol>'
  )
  expect(editableElementToMarkdown(root)).toBe("- First\n\n1. Second")
})
