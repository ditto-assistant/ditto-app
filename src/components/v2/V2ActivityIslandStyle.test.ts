import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("V2 notched iPhone activity island styles", () => {
  it("overlaps the portrait safe-area boundary", () => {
    expect(styles).toMatch(
      /\.v2-persistent-island\.is-notch-attached \{[\s\S]*?top: max\(0px, calc\(env\(safe-area-inset-top, 0px\) - 10px\)\);/
    )
    expect(styles).toMatch(
      /\.v2-island-anchor\.is-notch \.v2-island-toggle \{[\s\S]*?border-radius: 14px 14px 23px 23px;/
    )
  })

  it("returns to a detached top-centred capsule in landscape", () => {
    expect(styles).toMatch(
      /@media \(orientation: landscape\) \{[\s\S]*?\.v2-persistent-island\.is-notch-attached \{[\s\S]*?top: calc\(10px \+ env\(safe-area-inset-top, 0px\)\);/
    )
  })
})
