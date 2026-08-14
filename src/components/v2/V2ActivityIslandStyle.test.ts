import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("V2 notched iPhone activity island styles", () => {
  it("starts at the physical top edge and spans the portrait safe area", () => {
    expect(styles).toMatch(
      /\.v2-persistent-island\.is-notch-attached \{[\s\S]*?top: 0;[\s\S]*?width: clamp\(158px, 41vw, 184px\);[\s\S]*?height: calc\(env\(safe-area-inset-top, 0px\) \+ 42px\);/
    )
    expect(styles).toMatch(
      /\.v2-island-anchor\.is-notch \.v2-island-toggle \{[\s\S]*?height: 100%;[\s\S]*?border-radius: 0 0 23px 23px;[\s\S]*?padding-top: env\(safe-area-inset-top, 0px\);/
    )
  })

  it("returns to a detached top-centred capsule in landscape", () => {
    expect(styles).toMatch(
      /@media \(orientation: landscape\) \{[\s\S]*?\.v2-persistent-island\.is-notch-attached \{[\s\S]*?top: calc\(10px \+ env\(safe-area-inset-top, 0px\)\);/
    )
  })
})
