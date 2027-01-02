import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const read = (path: string): string => readFileSync(resolve(path), "utf8")
const theme = read("src/components/shell/StudioTheme.css")
const app = read("src/components/shell/app.css")

/** The body of the first rule whose selector ends with `selectorEnd`. */
const ruleBody = (css: string, selectorEnd: string): string => {
  const start = css.indexOf(`${selectorEnd} {`)
  expect(start, selectorEnd).toBeGreaterThan(-1)
  return css.slice(start, css.indexOf("}", start))
}

// A control that draws both the outline and the ring (a box-shadow) shows two
// focus frames, one inside the other (DITTO-5353).
describe("one focus frame per control", () => {
  it("drops the shared ring where the shell draws its outline", () => {
    const body = ruleBody(theme, "    textarea\n  ):focus-visible")
    expect(body).toContain("outline: 2px solid var(--app-action);")
    expect(body).toContain("box-shadow: none;")
  })

  it("drops the !important ring of icon buttons, except in Settings", () => {
    expect(theme).toMatch(
      /\[data-icon-only="true"\]\s*\):focus-visible:not\(\s*:where\(\.settings-surface-scroll:not\(\[data-settings-tab="models"\]\) \*\)\s*\) \{\s*box-shadow: none !important;/
    )
  })

  it("drops the ring in drawers, which draw their own outline", () => {
    const body = ruleBody(
      app,
      "#v2-top-drawer-root :is(button, a, input, textarea, select):focus-visible"
    )
    expect(body).toContain("outline: 2px solid var(--app-ink);")
    expect(body).toContain("box-shadow: none;")
    expect(app).toMatch(
      /#v2-top-drawer-root\s+button:is\([^)]*\[data-icon-only="true"\]\s*\):focus-visible \{\s*box-shadow: none !important;/
    )
  })
})
