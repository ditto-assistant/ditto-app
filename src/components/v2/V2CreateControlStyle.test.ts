import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("V2 sidebar Create control", () => {
  it("keeps the labelled control full-sized without a desktop breakpoint", () => {
    const controlRule = styles.match(
      /\.v2-create-control\.is-labelled \{([\s\S]*?)\}/
    )?.[1]
    const iconRule = styles.match(
      /\.v2-create-control\.is-labelled > \.v2-icon \{([\s\S]*?)\}/
    )?.[1]

    expect(controlRule).toContain("min-height: 96px")
    expect(controlRule).toContain("flex-direction: column")
    expect(iconRule).toContain("width: 48px")
    expect(iconRule).toContain("height: 48px")
  })
})
