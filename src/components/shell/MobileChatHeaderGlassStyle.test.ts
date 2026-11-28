import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(
  resolve("src/components/shell/StudioShell.css"),
  "utf8"
)

/** The text of the `@media` block that contains `marker`. */
const mediaContaining = (marker: string) => {
  const at = styles.indexOf(marker)
  expect(at).toBeGreaterThan(-1)
  // Walk back past any earlier @media block that closes before the marker.
  for (
    let open = styles.lastIndexOf("@media", at);
    open !== -1;
    open = styles.lastIndexOf("@media", open - 1)
  ) {
    let depth = 0
    for (
      let index = styles.indexOf("{", open);
      index < styles.length;
      index++
    ) {
      if (styles[index] === "{") depth++
      else if (styles[index] === "}" && --depth === 0) {
        if (index > at) return styles.slice(open, index + 1)
        break
      }
    }
  }
  throw new Error(`no @media block encloses ${marker}`)
}

describe("phone chat header glass", () => {
  it("defines the glass material at every width, not only on desktop", () => {
    const token = styles.indexOf("--app-bar-glass-fill:")
    expect(token).toBeGreaterThan(-1)
    const enclosingMedia = styles.lastIndexOf("@media", token)
    const enclosingClose = styles.lastIndexOf("\n}", token)
    // Either no @media precedes the token, or that block has already closed.
    expect(enclosingMedia === -1 || enclosingClose > enclosingMedia).toBe(true)
  })

  it("draws the agent chat header like the desktop bar on phones", () => {
    const phone = mediaContaining("--app-phone-bar-pill-height")
    expect(phone).toContain("@media (max-width: 1023px)")
    // Centred glass title capsule.
    expect(phone).toMatch(
      /\[data-compact-agent-header="true"\]\s+\.studio-breadcrumbs\s*\{[^}]*left: 50%[^}]*translate\(-50%, -50%\)/
    )
    expect(phone).toMatch(
      /\.header-title-pill\s*\{[^}]*background: var\(--app-bar-glass-sheen\), var\(--app-bar-glass-fill\)/
    )
    // Live mode draws one capsule across both trailing buttons.
    expect(phone).toMatch(/\.header-live-mode::before\s*\{\s*right: -46px;/)
  })

  it("keeps the bar's sheet while a drawer or search hangs from it", () => {
    const phone = mediaContaining("--app-phone-bar-pill-height")
    const canvas = phone.indexOf("background: var(--app-canvas)")
    expect(canvas).toBeGreaterThan(-1)
    const selector = phone.slice(phone.lastIndexOf("}", canvas), canvas)
    expect(selector).toContain('[data-header-drawer-layout="idle"]')
    expect(selector).toContain('[data-studio-card-visible="true"]')
    expect(selector).toContain(".is-search-open")
  })

  it("keeps 44px touch targets around the 36px capsules", () => {
    const phone = mediaContaining("--app-phone-bar-pill-height")
    expect(phone).toContain("--app-phone-bar-pill-height: 36px")
    expect(phone).toMatch(/\.header-title-pill::after\s*\{[^}]*inset: -5px 0/)
    expect(phone).toMatch(/::before\s*\{[^}]*inset: 4px/)
  })
})
