import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const read = (path: string) =>
  readFileSync(resolve("src/components", path), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    ""
  )

// The shell's pressed style sets `transform` on every button, so a button that
// is placed with `transform` jumps away while it is pressed and the click is
// lost (DITTO-5331). `translate` is a separate property and survives the press.
describe("Buttons placed with an offset stay put while pressed", () => {
  it("still has a pressed style that replaces transform", () => {
    expect(read("shell/app.css")).toMatch(
      /\.product-shell button[^{]*:active \{\s*transform: scale/
    )
  })

  it.each([
    ["ChatFeed.css", ".chat-jump-latest"],
    ["shell/app.css", ".thread-row-menu"],
  ])("%s %s uses translate, not transform", (path, selector) => {
    const start = `\n${selector} {`
    const styles = read(path)
    expect(styles).toContain(start)
    const body = styles.split(start)[1].split("}")[0]
    expect(body).toMatch(/\btranslate: [^;]*-50%/)
    expect(body).not.toMatch(/(^|\s)transform:/)
  })

  // A reset left on `transform` would no longer cancel the offset.
  it.each([
    "shell/app.css",
    "shell/BotSidebar.css",
    "shell/StudioShell.css",
    "shell/ChatContactsSidebar.css",
  ])("%s resets the chat row menu with translate", (path) => {
    const rules = read(path).match(/\.thread-row-menu \{[^}]*\}/g) ?? []
    expect(rules.length).toBeGreaterThan(0)
    for (const rule of rules) expect(rule).not.toMatch(/\stransform:/)
  })
})
