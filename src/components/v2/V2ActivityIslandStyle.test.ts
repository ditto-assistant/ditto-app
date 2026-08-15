import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("V2 software activity island styles", () => {
  it("keeps the capsule detached below the device safe area", () => {
    expect(styles).toMatch(
      /\.v2-persistent-island \{[\s\S]*?top: calc\(10px \+ env\(safe-area-inset-top, 0px\)\);[\s\S]*?width: 126px;[\s\S]*?height: 44px;/
    )
    expect(styles).not.toContain("is-notch-attached")
    expect(styles).not.toContain("is-notch")
  })

  it("grows software notifications as one continuous ink surface", () => {
    expect(styles).toMatch(
      /\.v2-island-anchor\.has-liquid-notification\.is-software \.v2-island-toggle \{[\s\S]*?border-bottom-color: transparent;[\s\S]*?border-radius: 22px 22px 12px 12px;/
    )
    expect(styles).toMatch(
      /\.v2-island-notification\[data-island-presentation="software"\] \{[\s\S]*?top: 36px;[\s\S]*?border-top-color: transparent;[\s\S]*?padding-top: 18px;/
    )
  })
})
