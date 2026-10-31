import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")

describe("V2 file preview responsive action ribbon", () => {
  it("queries the preview bar without containing fixed modal descendants", () => {
    const previewRule = styles.match(/\.file-preview\s*\{([\s\S]*?)\}/)?.[1]
    const previewBarRule = styles.match(/\.preview-bar\s*\{([\s\S]*?)\}/)?.[1]
    const ribbonRule = styles.match(/\.preview-ribbon\s*\{([\s\S]*?)\}/)?.[1]
    const wideContainerRule = styles.match(
      /@container\s+file-preview\s*\(min-width:\s*760px\)\s*\{([\s\S]*?)\n\}/
    )?.[1]

    expect(previewRule).not.toContain("container:")
    expect(previewBarRule).toContain("container: file-preview / inline-size")
    expect(ribbonRule).toContain("display: none")
    expect(wideContainerRule).toMatch(
      /\.preview-ribbon\s*\{[\s\S]*?display:\s*flex/
    )
    // The overflow trigger is a plain .preview-action outside the ribbon,
    // so no base rule for that class may hide it.
    expect(styles).not.toMatch(/\.preview-action\s*\{[^}]*display:\s*none/)
  })
})
