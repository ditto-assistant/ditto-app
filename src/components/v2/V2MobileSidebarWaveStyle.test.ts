import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const shellSource = readFileSync(
  resolve("src/components/v2/V2Shell.tsx"),
  "utf8"
)
const waveSource = readFileSync(
  resolve("src/components/v2/V2MobileSidebarWave.tsx"),
  "utf8"
)

describe("V2 mobile sidebar wave material", () => {
  it("uses the canonical wave-grid still behind the revealed sidebar", () => {
    expect(styles).toMatch(
      /\.v2-sidebar-overlay::before \{[\s\S]*?background-image: url\("\/assets\/v2-waitlist\/wave-grid\.webp"\);[\s\S]*?background-position: center;[\s\S]*?background-size: cover;/
    )
    expect(styles).toMatch(
      /\.v2-mobile-sidebar,[\s\S]*?background: transparent;/
    )
  })

  it("layers the live canvas above the still and below the gradient", () => {
    expect(styles).toMatch(
      /\.v2-sidebar-overlay::before \{[\s\S]*?z-index: 0;[\s\S]*?wave-grid\.webp/
    )
    expect(styles).toMatch(
      /\.v2-mobile-sidebar-wave \{[\s\S]*?inset: 0;[\s\S]*?z-index: 1;[\s\S]*?width: 100%;[\s\S]*?height: 100%;[\s\S]*?overflow: hidden;[\s\S]*?filter: grayscale\(1\) contrast\(1\.16\) brightness\(0\.86\);/
    )
    expect(styles).toMatch(
      /\.v2-sidebar-overlay::after \{[\s\S]*?z-index: 2;[\s\S]*?background: linear-gradient\(/
    )
    expect(styles).toMatch(
      /\.v2-sidebar-overlay:has\(> \.v2-mobile-sidebar-wave\.is-ready\)::before \{[\s\S]*?opacity: 0;/
    )
    expect(styles).toMatch(
      /\.v2-mobile-sidebar-wave-canvas \{[\s\S]*?inset: 0;[\s\S]*?width: 100%;[\s\S]*?height: 100%;/
    )
  })

  it("runs one display-cadence loop only while the canvas is visible", () => {
    expect(waveSource).toContain("window.requestAnimationFrame(render)")
    expect(waveSource).toContain('document.addEventListener("visibilitychange"')
    expect(waveSource).toContain("new IntersectionObserver")
    expect(waveSource).toContain("new ResizeObserver")
    expect(waveSource).toContain("Math.min(window.devicePixelRatio || 1, 1.5)")
    expect(
      waveSource.match(/window\.requestAnimationFrame\(render\)/g)
    ).toHaveLength(2)
  })

  it("mounts the canvas only with the drawer and keeps reduced motion static", () => {
    expect(waveSource).toMatch(
      /prefers-reduced-motion: reduce[\s\S]*?<Show when=\{!reducedMotion\}>[\s\S]*?<canvas/
    )
    expect(waveSource).not.toContain("<video")
    expect(shellSource).toMatch(
      /function V2MobileSidebar\([\s\S]*?<V2MobileSidebarWave \/>[\s\S]*?id="v2-mobile-sidebar"/
    )
  })

  it("alpha-inverts the wave into a black-hot field in light mode", () => {
    expect(styles).toMatch(
      /html:not\(\.dark\) \.v2-sidebar-overlay::before \{[\s\S]*?opacity: 0\.68;[\s\S]*?filter: invert\(1\)[\s\S]*?mix-blend-mode: multiply;/
    )
    expect(styles).toMatch(
      /html:not\(\.dark\) \.v2-mobile-sidebar-wave \{[\s\S]*?opacity: 0\.68;[\s\S]*?filter: invert\(1\)[\s\S]*?mix-blend-mode: multiply;/
    )
  })

  it("styles the app mark as one raised wave-grid tile", () => {
    expect(styles).toMatch(
      /\.v2-app-mark \{[\s\S]*?border-radius: 18%;[\s\S]*?background: linear-gradient\(/
    )
  })
})
