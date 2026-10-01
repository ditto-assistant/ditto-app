import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(
  resolve("src/components/v2/V2ChatContactsSidebar.css"),
  "utf8"
)

describe("Chat directory layout", () => {
  it("never exposes sticky hover feedback outside hover-capable media", () => {
    // Remove complete hover-gated blocks, including their nested rule braces.
    // Any remaining :hover would apply to touch releases as well.
    let ungated = styles
    let start: number
    while ((start = ungated.indexOf("@media (hover: hover) {")) !== -1) {
      let cursor = ungated.indexOf("{", start) + 1
      let depth = 1
      while (depth && cursor < ungated.length) {
        if (ungated[cursor] === "{") depth++
        if (ungated[cursor] === "}") depth--
        cursor++
      }
      expect(depth).toBe(0)
      ungated = ungated.slice(0, start) + ungated.slice(cursor)
    }
    expect(
      ungated.replace(/\/\*[\s\S]*?\*\//g, "").includes(":hover"),
      "Hover feedback must be gated to hover-capable pointers"
    ).toBe(false)
    expect(ungated).toMatch(
      /\.v2-chat-contact-detail\.is-embedded\s+\.v2-chat-contact-profile__actions\s+button:active\s*\{[^}]*background: var\(--v2-control-hover\);/
    )
  })

  it("uses the same avatar/name columns for agents and apps with a separate trailing touch disclosure", () => {
    expect(styles).toMatch(
      /\.v2-chat-contact-row \{[^}]*grid-template-columns: 28px minmax\(0, 1fr\) 44px;/
    )
    expect(styles).toMatch(
      /\.v2-chat-contact-group__head \{[^}]*grid-template-columns: minmax\(0, 1fr\) 44px;/
    )
    expect(styles).toMatch(
      /\.v2-chat-contact-group__head \.v2-chat-contact-row \{[^}]*grid-template-columns: 28px minmax\(0, 1fr\);/
    )
    expect(styles).toMatch(
      /\.v2-chat-contact-group__toggle \{[^}]*width: 44px;[^}]*height: 44px;/
    )
    expect(styles).not.toMatch(
      /\.v2-chat-contact-group__head \.v2-chat-contact-mark \{/
    )
  })

  it("presents a selected mobile contact as a full foreground surface", () => {
    expect(styles).toMatch(
      /\.v2-mobile-contact-surface \{[^}]*position: absolute;[^}]*inset: 0;[^}]*overflow: hidden;[^}]*background: var\(--v2-surface\);/
    )
    expect(styles).toMatch(
      /\.v2-mobile-contact-surface > \.v2-chat-contacts \{[^}]*width: min\(100%, 720px\);[^}]*margin-inline: auto;/
    )
  })
})
