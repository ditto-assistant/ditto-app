import { afterEach, describe, expect, it, vi } from "vitest"
import { externalImageHosts, markdownToPdfBlob } from "./artifactDownloads"

describe("markdownToPdfBlob", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    "data:image/png;base64,aW1hZ2U=",
    "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E",
  ])("embeds inline images when data fetches are blocked (%s)", async (src) => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("Blocked by CSP"))
    const revokeObjectURL = vi.fn()
    const imageSources: string[] = []
    vi.stubGlobal("fetch", fetch)
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => "blob:export-image"),
      revokeObjectURL,
    })
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = 120
        naturalHeight = 60
        onload?: () => void
        set src(value: string) {
          imageSources.push(value)
          queueMicrotask(() => this.onload?.())
        }
      }
    )
    vi.stubGlobal("document", {
      createElement: () => ({
        getContext: () => ({ drawImage: vi.fn() }),
        toBlob: (callback: (blob: Blob) => void) =>
          callback(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])])),
      }),
    })

    const pdf = await (
      await markdownToPdfBlob(`![Inline diagram](${src})`)
    ).text()

    expect(pdf).toContain("/Subtype /Image")
    expect(pdf).not.toContain("(Inline diagram)")
    expect(fetch).not.toHaveBeenCalled()
    expect(imageSources).toEqual([src])
    expect(revokeObjectURL).not.toHaveBeenCalled()
  })

  it("writes a valid page tree with page kids as an array", async () => {
    const blob = await markdownToPdfBlob(
      "# Export Test\n\nThis content should render in a downloaded PDF.",
      "Artifact Export"
    )

    const pdf = await blob.text()

    expect(blob.type).toBe("application/pdf")
    expect(pdf).toContain("/Type /Pages")
    expect(pdf).toContain("/Kids [6 0 R]")
    expect(pdf).not.toContain("/Kids 6 0 R")
    expect(pdf).not.toContain("(Artifact Export)")
    expect(pdf).toContain("(Export Test)")
    expect(pdf).toContain("(This content should render in a downloaded PDF.)")
  })

  it("renders Markdown thematic breaks as PDF rules instead of text", async () => {
    const blob = await markdownToPdfBlob("Alpha\n\n---\n\nBeta", "Rule Export")
    const pdf = await blob.text()

    expect(pdf).toContain("(Alpha)")
    expect(pdf).toContain("(Beta)")
    expect(pdf).not.toContain("(---)")
    expect(pdf).toContain("54.0 684.0 m 558.0 684.0 l S")
  })

  it("keeps escaped markup as text and decodes entities once", async () => {
    const blob = await markdownToPdfBlob(
      "Use &lt;script&gt; tags, <b>bold</b> and &amp;lt; signs"
    )
    const pdf = await blob.text()

    expect(pdf).toContain("Use <script> tags, bold and &lt; signs")
  })

  it("renders Markdown tables as PDF table cells", async () => {
    const blob = await markdownToPdfBlob(
      [
        "# Table Export",
        "",
        "| Name | Status |",
        "| --- | --- |",
        "| Alpha | Ready |",
        "| Beta | Needs review |",
      ].join("\n"),
      "Table Export"
    )
    const pdf = await blob.text()

    expect(pdf).toContain("(Name)")
    expect(pdf).toContain("(Status)")
    expect(pdf).toContain("(Alpha)")
    expect(pdf).toContain("(Ready)")
    expect(pdf).toContain("(Beta)")
    expect(pdf).toContain("(Needs review)")
    expect(pdf).not.toContain("(---)")
    expect(pdf).toContain(" re S Q")
  })

  it("keeps escaped pipes inside Markdown table cells", async () => {
    const blob = await markdownToPdfBlob(
      ["| Pattern | Meaning |", "| --- | --- |", "| `a\\|b` | Either |"].join(
        "\n"
      ),
      "Escaped Pipe Export"
    )
    const pdf = await blob.text()

    expect(pdf).toContain("(a|b)")
    expect(pdf).toContain("(Either)")
  })

  it("wraps long Markdown table cells instead of dropping content", async () => {
    const blob = await markdownToPdfBlob(
      [
        "| Feature | Notes |",
        "| --- | --- |",
        "| Tables | This cell has enough words to wrap across multiple PDF text lines while staying inside the table grid. |",
      ].join("\n"),
      "Long Table Export"
    )
    const pdf = await blob.text()

    expect(pdf).toContain(
      "(This cell has enough words to wrap across multiple)"
    )
    expect(pdf).toContain(
      "(PDF text lines while staying inside the table grid.)"
    )
  })

  it("renders Markdown image lines as inline PDF images", async () => {
    const blob = await markdownToPdfBlob(
      "Intro\n\n![Launch sketch](https://example.com/launch.jpg)\n\nOutro",
      "Image Export",
      {
        includeExternalImages: true,
        loadImage: async () => ({
          dataHex: "FFD8FFD9",
          width: 640,
          height: 320,
        }),
      }
    )
    const pdf = await blob.text()

    expect(pdf).toContain("(Intro)")
    expect(pdf).toContain("(Outro)")
    expect(pdf).toContain("/Subtype /Image")
    expect(pdf).toContain("/XObject << /Im1 6 0 R >>")
    expect(pdf).toContain("/Im1 Do")
    expect(pdf).not.toContain("(Launch sketch)")
  })

  it("preserves French accented characters using WinAnsi byte encoding", async () => {
    const blob = await markdownToPdfBlob(
      "# Début\n\nArrêt des séances de kinésithérapie après rééducation.",
      "Accents Export"
    )

    const bytes = new Uint8Array(await blob.arrayBuffer())
    // Each accented letter must survive as a single WinAnsi byte rather than
    // being stripped (Début -> Dbut) or re-expanded into UTF-8 byte pairs.
    const contains = (sequence: number[]) => {
      for (let start = 0; start + sequence.length <= bytes.length; start += 1) {
        let matched = true
        for (let offset = 0; offset < sequence.length; offset += 1) {
          if (bytes[start + offset] !== sequence[offset]) {
            matched = false
            break
          }
        }
        if (matched) return true
      }
      return false
    }

    // "Début" with é as WinAnsi byte 0xE9
    expect(contains([0x44, 0x65, 0x62, 0x75, 0x74])).toBe(false)
    expect(contains([0x44, 0xe9, 0x62, 0x75, 0x74])).toBe(true)
    // "Arrêt" with ê as WinAnsi byte 0xEA
    expect(contains([0x41, 0x72, 0x72, 0xea, 0x74])).toBe(true)
    // é (0xE9) should never appear as its UTF-8 pair 0xC3 0xA9
    expect(contains([0xc3, 0xa9])).toBe(false)

    const pdf = new TextDecoder("latin1").decode(bytes)
    expect(pdf).toContain("/Encoding /WinAnsiEncoding")
  })

  it("degrades characters outside WinAnsi without breaking byte offsets", async () => {
    const blob = await markdownToPdfBlob(
      [
        "De\u0301but \u00e0 10\u202f\u20ac, \u22125 degr\u00e9s", // combining accent, narrow space, minus
        "\u010capek \u0141\u00f3d\u017a na\u00adme",
        "\u4f60\u597d \u{1f680}Launch (caf\u00e9)",
      ].join("\n\n"),
      "Mixed"
    )
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const pdf = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("")

    expect(pdf).toContain("(D\xe9but \xe0 10 \x80, -5 degr\xe9s)")
    expect(pdf).toContain("(Capek L\xf3dz name)")
    expect(pdf).toContain("(?? Launch \\(caf\xe9\\))")

    // Every xref entry and stream length must match the serialized bytes.
    const xrefOffset = Number(/startxref\n(\d+)/.exec(pdf)?.[1])
    expect(pdf.slice(xrefOffset, xrefOffset + 4)).toBe("xref")
    const offsets = [...pdf.slice(xrefOffset).matchAll(/^(\d{10}) 00000 n/gm)]
    expect(offsets.length).toBeGreaterThan(0)
    offsets.forEach((entry, index) => {
      const at = Number(entry[1])
      expect(pdf.slice(at).startsWith(`${index + 1} 0 obj`)).toBe(true)
    })
    const streams = [...pdf.matchAll(/\/Length (\d+) >>\nstream\n/g)]
    expect(streams.length).toBeGreaterThan(0)
    for (const stream of streams) {
      const end = stream.index + stream[0].length + Number(stream[1])
      expect(pdf.slice(end).startsWith("\nendstream")).toBe(true)
    }
  })

  it("leaves images from other websites out unless the person agreed", async () => {
    const markdown = [
      "![Outside](https://attacker.example/leak.png?d=secret)",
      "![Again](https://attacker.example/other.png)",
      "![Other](//second.example/pic.png)",
      "![Own](https://cdn.heyditto.ai/pic.png)",
      "![Artifact](ditto://artifact/abc)",
      "```",
      "![Code](https://code.example/pic.png)",
      "```",
    ].join("\n")
    expect(externalImageHosts(markdown)).toEqual([
      "attacker.example",
      "second.example",
    ])
    const loaded: string[] = []
    const loadImage = async (src: string) => {
      loaded.push(src)
      return null
    }
    const pdf = await (
      await markdownToPdfBlob(markdown, "Export", { loadImage })
    ).text()
    expect(loaded).toEqual([
      "https://cdn.heyditto.ai/pic.png",
      "ditto://artifact/abc",
    ])
    expect(pdf).toContain("(Outside)")

    loaded.length = 0
    await markdownToPdfBlob(markdown, "Export", {
      loadImage,
      includeExternalImages: true,
    })
    expect(loaded).toHaveLength(5)
  })

  it("falls back to image alt text when an image cannot be loaded", async () => {
    const blob = await markdownToPdfBlob(
      "![Missing diagram](https://example.com/missing.png)",
      "Fallback Export",
      {
        includeExternalImages: true,
        loadImage: async () => null,
      }
    )
    const pdf = await blob.text()

    expect(pdf).toContain("(Missing diagram)")
    expect(pdf).not.toContain("/Subtype /Image")
  })
})
