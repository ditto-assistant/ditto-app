import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import brandThemes from "@/lib/brand-kit-themes.json"

const styles = readFileSync(resolve("src/styles/brand-kit-themes.css"), "utf8")
const shellSource = readFileSync(
  resolve("src/components/v2/V2Shell.tsx"),
  "utf8"
)
const waveSource = readFileSync(
  resolve("src/components/v2/V2MobileSidebarWave.tsx"),
  "utf8"
)

describe("brand-kit wave material", () => {
  it("preserves all 170 supplied OKLCH roles and matching fallback posters", () => {
    for (const [palette, theme] of Object.entries(brandThemes.themes)) {
      for (const [mode, tokens] of Object.entries(theme.modes)) {
        const selector = `[data-ditto-theme="${palette}"][data-ditto-mode="${mode}"]`
        const block = styles.slice(styles.indexOf(selector))
        const body = block.slice(0, block.indexOf("}"))
        expect(Object.keys(tokens)).toHaveLength(17)
        for (const [role, value] of Object.entries(tokens)) {
          expect(body).toContain(`${role}: ${value};`)
        }
        expect(styles).toContain(`ditto-wavegrid-${palette}-${mode}.png`)
      }
    }
  })

  it("keeps kit colors without the retired grayscale and inversion filters", () => {
    expect(styles).toContain("background-image: var(--ditto-wavegrid-poster)")
    expect(styles).toContain("filter: none")
    expect(styles).toContain("mix-blend-mode: normal")
    expect(styles).not.toContain("filter: invert")
    expect(styles).not.toContain("filter: grayscale")
  })

  it("pauses offscreen and reduced motion and observes theme changes", () => {
    expect(waveSource).toContain("!reducedMotion?.matches")
    expect(waveSource).toContain("new IntersectionObserver")
    expect(waveSource).toContain("new ResizeObserver")
    expect(waveSource).toContain("new MutationObserver(syncTheme)")
    expect(waveSource).toContain('document.addEventListener("visibilitychange"')
    expect(waveSource).toContain("themeObserver?.disconnect()")
    expect(waveSource).toContain('reducedMotion?.removeEventListener("change"')
  })

  it("keeps the animated wave in the waitlist and the app drawer lightweight", () => {
    // The mobile app menu is an opaque, interactive navigation surface. Its
    // decorative canvas was removed to keep the drawer lightweight; the
    // waitlist still uses the live wave component.
    expect(shellSource).not.toContain("V2MobileSidebarWave")
    const waitlist = readFileSync(
      resolve("src/components/v2/V2WaitlistScreen.tsx"),
      "utf8"
    )
    expect(waitlist).toContain("<V2MobileSidebarWave />")
    expect(waitlist).not.toContain("wave-loop.webm")
  })
})
