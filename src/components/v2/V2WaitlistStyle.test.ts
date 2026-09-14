import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const styles = readFileSync("src/components/v2/V2WaitlistScreen.css", "utf8")
const screen = readFileSync("src/components/v2/V2WaitlistScreen.tsx", "utf8")

describe("V2 waitlist brand contract", () => {
  it("inherits the selected kit palette instead of pinning a legacy dark palette", () => {
    expect(styles).not.toContain("--v2-canvas: oklch")
    expect(styles).toContain("background: var(--v2-surface)")
    expect(styles).not.toContain("backdrop-filter")
  })
  it("uses the shared kit wave and exactly one wordmark", () => {
    expect(screen).toContain("<V2MobileSidebarWave />")
    expect(screen.match(/<V2Wordmark /g)).toHaveLength(1)
    expect(screen).not.toContain("<LiveModeFaceMark")
    expect(screen).not.toContain("<video")
  })
})
