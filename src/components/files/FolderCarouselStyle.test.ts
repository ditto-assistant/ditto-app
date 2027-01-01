import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")

describe("V2 folder carousel style contract", () => {
  it("keeps all desktop folders in one compact static row", () => {
    const desktopGridRule = styles.match(
      /^\.storage-folder-grid\s*\{[^}]+\}/ms
    )?.[0]
    const desktopLabelRule = styles.match(
      /^\.storage-folder-grid \.storage-folder-label\s*\{[^}]+\}/ms
    )?.[0]

    expect(desktopGridRule).toContain(
      "grid-template-columns: repeat(6, minmax(96px, 160px))"
    )
    expect(desktopGridRule).toContain("justify-content: space-between")
    expect(desktopGridRule).toContain("gap: 8px")
    expect(desktopGridRule).not.toContain("overflow")
    expect(desktopLabelRule).toContain(
      "grid-template-columns: 16px minmax(0, 1fr)"
    )
    expect(desktopLabelRule).toContain("min-height: 56px")
    expect(desktopLabelRule).toContain("margin-top: -16px")
  })

  it("does not replace a folder orbit transform while the button is pressed", () => {
    const pressedButtonRule = styles.match(
      /\.product-shell\s+button[^{]+:active\s*\{[^}]+\}/s
    )?.[0]

    expect(pressedButtonRule).toContain(":not(.storage-folder)")
  })

  it("shapes each foreground nameplate as an attached folder front", () => {
    const labelRule = styles.match(/^\.storage-folder-label\s*\{[^}]+\}/ms)?.[0]
    const folderTabRule = styles.match(
      /^\.storage-folder-label::before\s*\{[^}]+\}/ms
    )?.[0]

    expect(labelRule).toContain("border-radius: 5px 17px 17px")
    expect(folderTabRule).toContain("top: -10px")
    expect(folderTabRule).toContain("border-bottom: 0")
    expect(folderTabRule).toContain('content: ""')
  })

  it("keeps the carousel stage fixed while folders rotate through slots", () => {
    const railRule = styles.match(
      /\.storage-folder-rail\.is-circular\s*\{[^}]+\}/s
    )?.[0]
    const folderRule = styles.match(
      /\.storage-folder-rail\.is-circular \.storage-folder\s*\{[^}]+\}/s
    )?.[0]
    const directManipulationRule = styles.match(
      /\.storage-folder-rail\.is-circular\.is-user-controlled \.storage-folder\s*\{[^}]+\}/s
    )?.[0]
    const directLabelRule = styles.match(
      /\.storage-folder-rail\.is-circular\.is-user-controlled\s+\.storage-folder-label\s*\{[^}]+\}/s
    )?.[0]
    const directPortraitRule = styles.match(
      /\.storage-folder-rail\.is-circular\.is-user-controlled\s+\.storage-folder-portrait\s*\{[^}]+\}/s
    )?.[0]
    const interactivePortraitRule = styles.match(
      /\.storage-folder-rail\.is-circular\s+\.storage-folder:is\(:hover, :focus-visible\)\s+\.storage-folder-portrait\s*\{[^}]+\}/s
    )?.[0]

    expect(railRule).toContain("--app-folder-loop-axis: 50% 50%")
    expect(railRule).toContain(
      "perspective-origin: var(--app-folder-loop-axis)"
    )
    expect(railRule).toContain("overflow: hidden")
    expect(railRule).toContain("touch-action: pan-y")
    expect(folderRule).toContain("position: absolute")
    expect(folderRule).toContain("inset-inline-start: 50%")
    expect(folderRule).toContain(
      "transform-origin: var(--app-folder-loop-axis)"
    )
    expect(folderRule).not.toContain("filter:")
    expect(folderRule).toContain("will-change: transform, opacity")
    expect(directManipulationRule).toContain("transition: none")
    expect(directLabelRule).toContain("transition: none")
    expect(directPortraitRule).toContain("transition: none")
    expect(directPortraitRule).toContain("transform: none")
    expect(interactivePortraitRule).toContain("transform: none")
  })

  it("uses the full narrow nameplate width for folder names", () => {
    const narrowLabelRule = styles.match(
      /@media \(max-width: 360px\)[\s\S]+?\.files-surface \.storage-folder-label\s*\{[^}]+\}/s
    )?.[0]
    const narrowIconRule = styles.match(
      /@media \(max-width: 360px\)[\s\S]+?\.files-surface \.storage-folder-label > \.brand-icon\s*\{[^}]+\}/s
    )?.[0]

    expect(narrowLabelRule).toContain("grid-template-columns: minmax(0, 1fr)")
    expect(narrowIconRule).toContain("display: none")
  })
})

it("keeps long Library folder names and descriptions inside their cards", () => {
  const library = readFileSync(
    resolve("src/components/files/Library.css"),
    "utf8"
  )
  const copy = library.match(/\.library-folder-copy\s*\{([^}]*)\}/)?.[1]
  expect(copy).toContain("max-width: 100%")
  expect(copy).toContain("overflow-wrap: anywhere")
})
