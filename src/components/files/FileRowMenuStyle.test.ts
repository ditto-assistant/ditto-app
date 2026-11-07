import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")

describe("V2 file row action geometry", () => {
  it("keeps the compact desktop control but uses the 44px target on mobile", () => {
    expect(styles).toMatch(
      /\.file-row-menu \{[\s\S]*?height: 36px;[\s\S]*?width: 36px;/
    )
    expect(styles).toMatch(
      /@media \(max-width: 1023px\) \{\s*\.file-row-menu \{[\s\S]*?width: var\(--app-target-min\);[\s\S]*?min-width: var\(--app-target-min\);[\s\S]*?height: var\(--app-target-min\);[\s\S]*?min-height: var\(--app-target-min\);/
    )
  })
})
