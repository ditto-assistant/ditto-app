import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("V2 mobile sidebar wave material", () => {
  it("uses the canonical wave-grid still behind the revealed sidebar", () => {
    expect(styles).toMatch(
      /\.v2-sidebar-overlay::before \{[\s\S]*?background-image: url\("\/assets\/v2-waitlist\/wave-grid\.webp"\);[\s\S]*?background-position: center;[\s\S]*?background-size: cover;/
    )
    expect(styles).toMatch(
      /\.v2-mobile-sidebar,[\s\S]*?background: transparent;/
    )
  })

  it("alpha-inverts the wave into a black-hot field in light mode", () => {
    expect(styles).toMatch(
      /html:not\(\.dark\) \.v2-sidebar-overlay::before \{[\s\S]*?opacity: 0\.68;[\s\S]*?filter: invert\(1\)[\s\S]*?mix-blend-mode: multiply;/
    )
  })

  it("styles the app mark as one raised wave-grid tile", () => {
    expect(styles).toMatch(
      /\.v2-app-mark \{[\s\S]*?border-radius: 18%;[\s\S]*?background: linear-gradient\(/
    )
  })
})
