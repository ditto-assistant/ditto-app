import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("V2 file preview responsive action ribbon", () => {
  it("queries the preview bar without containing fixed modal descendants", () => {
    const previewRule = styles.match(/\.v2-file-preview\s*\{([\s\S]*?)\}/)?.[1]
    const previewBarRule = styles.match(
      /\.v2-preview-bar\s*\{([\s\S]*?)\}/
    )?.[1]
    const ribbonRule = styles.match(/\.v2-preview-ribbon\s*\{([\s\S]*?)\}/)?.[1]
    const wideContainerRule = styles.match(
      /@container\s+v2-file-preview\s*\(min-width:\s*760px\)\s*\{([\s\S]*?)\n\}/
    )?.[1]

    expect(previewRule).not.toContain("container:")
    expect(previewBarRule).toContain("container: v2-file-preview / inline-size")
    expect(ribbonRule).toContain("display: none")
    expect(wideContainerRule).toMatch(
      /\.v2-preview-ribbon\s*\{[\s\S]*?display:\s*flex/
    )
    expect(wideContainerRule).toMatch(
      /\.v2-preview-overflow\s*\{[\s\S]*?display:\s*none/
    )
  })
})
