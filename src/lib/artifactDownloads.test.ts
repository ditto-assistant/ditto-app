import { describe, expect, it } from "vitest"
import { markdownToPdfBlob } from "./artifactDownloads"

describe("markdownToPdfBlob", () => {
  it("writes a valid page tree with page kids as an array", async () => {
    const blob = markdownToPdfBlob(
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
    const blob = markdownToPdfBlob("Alpha\n\n---\n\nBeta", "Rule Export")
    const pdf = await blob.text()

    expect(pdf).toContain("(Alpha)")
    expect(pdf).toContain("(Beta)")
    expect(pdf).not.toContain("(---)")
    expect(pdf).toContain("54.0 684.0 m 558.0 684.0 l S")
  })
})
