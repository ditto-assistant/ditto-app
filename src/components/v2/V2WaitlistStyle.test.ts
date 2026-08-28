import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(
  resolve("src/components/v2/V2WaitlistScreen.css"),
  "utf8"
)
const brandMotionStyles = readFileSync(
  resolve("src/components/brand/brand-wave-banner.css"),
  "utf8"
)
const wordmarkRevealStyles = brandMotionStyles.slice(
  brandMotionStyles.indexOf(".ditto-live-wordmark-morph {"),
  brandMotionStyles.indexOf(
    ".ditto-wave-round-mark.is-assembling .ditto-wave-eye-1"
  )
)

const ruleBody = (selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return styles.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? ""
}

describe("V2 waitlist visual contract", () => {
  it("pins the page to the V2 dark tokens in every app theme", () => {
    const darkSurface = ruleBody("html .v2-waitlist.v2-portal-scope")

    expect(darkSurface).toContain("color-scheme: dark")
    expect(darkSurface).toContain("--v2-canvas: oklch(15.5% 0.008 270)")
    expect(darkSurface).toContain("--v2-surface: oklch(20% 0.008 270)")
    expect(darkSurface).toContain("--v2-ink: oklch(94.5% 0.006 265)")
  })

  it("uses one solid card instead of a frosted modal", () => {
    const card = ruleBody(".v2-waitlist-card")

    expect(card).toContain("background: var(--v2-surface)")
    expect(card).not.toContain("backdrop-filter")
    expect(styles).toContain(".v2-waitlist-wordmark-reveal")
    expect(styles).not.toContain(".v2-waitlist-face")
  })

  it("plays the asset-kit wordmark reveal once and leaves the wave behind the card", () => {
    const card = ruleBody(".v2-waitlist-card")
    const pageWave = ruleBody(".v2-waitlist-wave")

    expect(wordmarkRevealStyles).toContain("ditto-live-bubble-to-pill")
    expect(wordmarkRevealStyles).not.toContain("infinite")
    expect(card).not.toContain("background-image")
    expect(pageWave).toContain(
      'background-image: url("/assets/v2-waitlist/wave-grid.webp")'
    )
  })

  it("keeps the Live Mode smile still and only fades its container", () => {
    const smile = ruleBody(".v2-waitlist-smile")
    const visibleSmile = ruleBody(".v2-waitlist-smile.is-visible")

    expect(smile).toContain("position: absolute")
    expect(smile).toContain("width: clamp(168px, 25vw, 210px)")
    expect(smile).toContain("opacity: 0")
    expect(smile).toContain("transition: opacity 240ms")
    expect(smile).not.toContain("animation:")
    expect(visibleSmile).toContain("opacity: 1")
  })
})
