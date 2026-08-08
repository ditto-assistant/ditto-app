import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("V2 mobile composer drawer styles", () => {
  it("reserves a complete controls shelf before the composer row", () => {
    expect(styles).toMatch(
      /\.v2-mobile-command-region \.composer-form-body \{[\s\S]*?grid-template-rows: 0 48px;/
    )
    expect(styles).toMatch(
      /\.composer-form-body\[data-v2-composer-layout="context"\] \{[\s\S]*?height: 108px !important;[\s\S]*?grid-template-rows: 52px 48px;/
    )
  })
})
