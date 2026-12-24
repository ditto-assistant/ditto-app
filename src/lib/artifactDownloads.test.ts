import { afterEach, describe, expect, it, vi } from "vitest"
import { markdownToPdfBlob } from "./artifactDownloads"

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

  it("falls back to image alt text when an image cannot be loaded", async () => {
    const blob = await markdownToPdfBlob(
      "![Missing diagram](https://example.com/missing.png)",
      "Fallback Export",
      {
        loadImage: async () => null,
      }
    )
    const pdf = await blob.text()

    expect(pdf).toContain("(Missing diagram)")
    expect(pdf).not.toContain("/Subtype /Image")
  })
})
