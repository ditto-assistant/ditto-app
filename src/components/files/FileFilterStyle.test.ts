import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")

describe("V2 file filter scroll containment", () => {
  it("contains hidden radio inputs within their agent options", () => {
    expect(styles).toMatch(
      /\.file-filter-agent-option\s*\{[^}]*\bposition:\s*relative;/
    )
    expect(styles).toMatch(
      /\.file-filter-agent-option > input\s*\{[^}]*\bposition:\s*absolute;/
    )
  })
})
