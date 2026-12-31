import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")

describe("New agent subject list", () => {
  it("leaves scrolling to the sheet, so no subject is cut or hidden", () => {
    const rules = [
      ...styles.matchAll(/(?:^|[},/])\s*\.agent-options\s*\{([^}]*)\}/g),
    ].map((match) => match[1])
    expect(rules.length).toBeGreaterThan(0)
    for (const rule of rules) {
      expect(rule).not.toMatch(/\b(max-height|height|overflow(-y)?):/)
    }
  })
})
