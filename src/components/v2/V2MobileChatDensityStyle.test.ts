import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const contactStyles = readFileSync(
  resolve("src/components/v2/V2ChatContactsSidebar.css"),
  "utf8"
)

const mobileStart = styles.indexOf("/* Mobile chat density pass. */")
const mobileEnd = styles.indexOf("/* End mobile chat density pass. */")
const mobileStyles = styles.slice(mobileStart, mobileEnd)

describe("V2 mobile chat density style contract", () => {
  it("leaves directory and detail scrolling to the contacts panel, not its outer wrapper", () => {
    const wrapper = styles.match(/\.v2-mobile-chat-directory \{([^}]*)\}/)?.[1]
    expect(wrapper).toContain("min-height: 0;")
    expect(wrapper).toContain("flex: 1;")
    expect(wrapper).toContain("overflow: hidden;")
    expect(wrapper).not.toContain("overflow-y: auto;")
    expect(contactStyles).toMatch(
      /\.v2-chat-contacts__directory,\s*\.v2-chat-contact-panel \{[^}]*min-height: 0;[^}]*overflow-y: auto;/
    )
  })
  it("keeps desktop shortcut hints out of the touch-first Chats surface", () => {
    expect(mobileStart).toBeGreaterThan(-1)
    expect(mobileEnd).toBeGreaterThan(mobileStart)
    expect(mobileStyles).toContain("@media (max-width: 1023px)")
    expect(mobileStyles).toMatch(
      /\.v2-chat-search-shortcut \{\s*display: none;\s*\}/
    )
  })

  it("tightens chat rows without dropping below accessible touch geometry", () => {
    expect(mobileStyles).toMatch(
      /\.v2-thread-row,[\s\S]*?\.v2-external-agents-header \{[\s\S]*?min-height: 52px;/
    )
    expect(mobileStyles).toMatch(
      /\.v2-thread-row \{[\s\S]*?padding-block: 4px;/
    )
  })

  it("compresses the command region without shrinking its 48px controls", () => {
    expect(mobileStyles).toMatch(
      /\.v2-mobile-command-region \{[\s\S]*?row-gap: 6px;[\s\S]*?padding: 6px 14px calc\(8px \+ env\(safe-area-inset-bottom\)\);/
    )
    expect(mobileStyles).not.toContain("--v2-composer-control")
    expect(styles).toMatch(
      /\.v2-product-shell \.v2-mobile-command-region \{[\s\S]*?--v2-composer-control: 48px;/
    )
  })
})
