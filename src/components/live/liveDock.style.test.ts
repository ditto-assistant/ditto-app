import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/live/liveDock.css"), "utf8")

/** The standalone rule (after a blank line), not a grouped selector list. */
function rule(selector: string): string {
  const start = styles.indexOf(`\n\n${selector} {`)
  expect(start).toBeGreaterThan(-1)
  return styles.slice(start, styles.indexOf("\n}", start))
}

describe("orb tool-call ring", () => {
  it("masks to a ring in legacy WebKit as well as standard engines", () => {
    const ring = rule(".live-orb-ring")
    const prefixed = ring.slice(
      ring.indexOf("-webkit-mask:"),
      ring.indexOf(";", ring.indexOf("-webkit-mask:"))
    )
    // Legacy WebKit discards the whole shorthand if it sees "exclude".
    expect(prefixed).not.toContain("exclude")
    expect(ring).toContain("-webkit-mask-composite: xor;")
    expect(ring).toMatch(/\n  mask:[\s\S]*?padding-box exclude,/)
  })
})
