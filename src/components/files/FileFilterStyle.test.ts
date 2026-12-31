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

  it("leaves scrolling to the menu, so no agent is hidden in a nested list", () => {
    const rules = [
      ...styles.matchAll(
        /([^{}]*\.file-filter-agent-list\b[^{}]*)\{([^}]*)\}/g
      ),
    ].map((match) => match[2])
    expect(rules.length).toBeGreaterThan(0)
    for (const rule of rules) {
      expect(rule).not.toMatch(/\b(max-height|height|overflow(-y)?):/)
    }
    expect(styles).toMatch(
      /\.file-filter-popover\s*\{[^}]*\boverflow-y:\s*auto;/
    )
  })
})
