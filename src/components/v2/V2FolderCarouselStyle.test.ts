import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("V2 folder carousel style contract", () => {
  it("shapes each foreground nameplate as an attached folder front", () => {
    const labelRule = styles.match(
      /^\.v2-storage-folder-label\s*\{[^}]+\}/ms
    )?.[0]
    const folderTabRule = styles.match(
      /\.v2-storage-folder-label::before\s*\{[^}]+\}/s
    )?.[0]

    expect(labelRule).toContain("border-radius: 5px 17px 17px")
    expect(folderTabRule).toContain("top: -10px")
    expect(folderTabRule).toContain("border-bottom: 0")
    expect(folderTabRule).toContain('content: ""')
  })

  it("keeps the carousel stage fixed while folders rotate through slots", () => {
    const railRule = styles.match(
      /\.v2-storage-folder-rail\.is-circular\s*\{[^}]+\}/s
    )?.[0]
    const folderRule = styles.match(
      /\.v2-storage-folder-rail\.is-circular \.v2-storage-folder\s*\{[^}]+\}/s
    )?.[0]
    const directManipulationRule = styles.match(
      /\.v2-storage-folder-rail\.is-circular\.is-user-controlled \.v2-storage-folder\s*\{[^}]+\}/s
    )?.[0]
    const directLabelRule = styles.match(
      /\.v2-storage-folder-rail\.is-circular\.is-user-controlled\s+\.v2-storage-folder-label\s*\{[^}]+\}/s
    )?.[0]
    const directPortraitRule = styles.match(
      /\.v2-storage-folder-rail\.is-circular\.is-user-controlled\s+\.v2-storage-folder-portrait\s*\{[^}]+\}/s
    )?.[0]

    expect(railRule).toContain("--v2-folder-loop-axis: 50% 50%")
    expect(railRule).toContain("perspective-origin: var(--v2-folder-loop-axis)")
    expect(railRule).toContain("overflow: hidden")
    expect(railRule).toContain("touch-action: pan-y")
    expect(folderRule).toContain("position: absolute")
    expect(folderRule).toContain("inset-inline-start: 50%")
    expect(folderRule).toContain("transform-origin: var(--v2-folder-loop-axis)")
    expect(folderRule).not.toContain("filter:")
    expect(folderRule).toContain("will-change: transform, opacity")
    expect(directManipulationRule).toContain("transition: none")
    expect(directLabelRule).toContain("transition: none")
    expect(directPortraitRule).toContain("transition: none")
    expect(directPortraitRule).toContain("transform: none")
  })
})
