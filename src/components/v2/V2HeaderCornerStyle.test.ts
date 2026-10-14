import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(
  resolve("src/components/v2/V2StudioShell.css"),
  "utf8"
)

const cornerRule = () => {
  const start = styles.indexOf(".v2-shell-stage:has(")
  expect(start).toBeGreaterThan(-1)
  return styles.slice(start, styles.indexOf("{", start))
}

describe("mobile header corners", () => {
  it("paints the stage in the surface colour only under surface-coloured pages", () => {
    const selector = cornerRule()
    expect(selector).toContain(".v2-files-surface")
    expect(selector).toContain(".v2-friends-surface")
    expect(selector).toContain(
      '.main-surface-shell[data-main-surface="agent-tasks"]'
    )
  })

  it("keeps canvas pages such as Settings on the canvas", () => {
    // Settings renders inside a main-surface-shell too, so an unqualified
    // match would give it the surface colour behind the header corners.
    const selector = cornerRule()
    expect(selector).not.toMatch(/\.main-surface-shell\s*[,)]/)
    expect(selector).not.toContain('data-main-surface="settings"')
  })
})
