import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("V2 file row action geometry", () => {
  it("keeps the compact desktop control but uses the 44px target on mobile", () => {
    expect(styles).toMatch(
      /\.v2-file-row-menu \{[\s\S]*?height: 36px;[\s\S]*?width: 36px;/
    )
    expect(styles).toMatch(
      /@media \(max-width: 1023px\) \{\s*\.v2-file-row-menu \{[\s\S]*?width: var\(--v2-target-min\);[\s\S]*?min-width: var\(--v2-target-min\);[\s\S]*?height: var\(--v2-target-min\);[\s\S]*?min-height: var\(--v2-target-min\);/
    )
  })
})
