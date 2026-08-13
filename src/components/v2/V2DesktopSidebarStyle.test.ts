import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("V2 desktop sidebar style contract", () => {
  it("uses flat theme surfaces instead of decorative gradients", () => {
    const desktop = styles.slice(
      styles.lastIndexOf("@media (min-width: 960px)")
    )

    expect(desktop).toContain("background: var(--v2-canvas)")
    expect(desktop).toContain("background: var(--v2-surface)")
    expect(desktop).toContain("background-image: none")
    expect(desktop).toContain("box-shadow: none !important")
    expect(desktop).toContain("backdrop-filter: none")
    expect(desktop).not.toContain("linear-gradient(")
    expect(desktop).not.toContain("radial-gradient(")
  })

  it("keeps the memory dropdown compact in the rail", () => {
    expect(styles).toMatch(
      /\.v2-global-rail-workspace \.v2-workspace-trigger \{[\s\S]*?min-height: 44px;/
    )
    expect(styles).toMatch(
      /\.v2-workspace-context\.is-compact[\s\S]*?:is\(\.v2-workspace-trigger-label, \.v2-workspace-trigger-caret\) \{[\s\S]*?display: none;/
    )
  })
})
