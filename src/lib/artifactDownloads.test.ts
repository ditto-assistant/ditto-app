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
})
