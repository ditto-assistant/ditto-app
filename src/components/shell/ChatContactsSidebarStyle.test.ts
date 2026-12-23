import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(
  resolve("src/components/shell/ChatContactsSidebar.css"),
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
      /\.chat-contact-detail\.is-embedded\s+\.chat-contact-profile__actions\s+button:active\s*\{[^}]*background: var\(--app-control-hover\);/
    )
  })

  it("uses the same avatar/name columns for agents and apps with a separate trailing touch disclosure", () => {
    expect(styles).toMatch(
      /\.chat-contact-row \{[^}]*grid-template-columns: 28px minmax\(0, 1fr\) 44px;/
    )
    expect(styles).toMatch(
      /\.chat-contact-group__head \{[^}]*grid-template-columns: minmax\(0, 1fr\) 44px;/
    )
    expect(styles).toMatch(
      /\.chat-contact-group__head \.chat-contact-row \{[^}]*grid-template-columns: 28px minmax\(0, 1fr\);/
    )
    expect(styles).toMatch(
      /\.chat-contact-group__toggle \{[^}]*width: 44px;[^}]*height: 44px;/
    )
    expect(styles).not.toMatch(
      /\.chat-contact-group__head \.chat-contact-mark \{/
    )
  })

  it("presents a selected mobile contact as a full foreground surface", () => {
    expect(styles).toMatch(
      /\.mobile-contact-surface \{[^}]*position: absolute;[^}]*inset: 0;[^}]*overflow: hidden;[^}]*background: var\(--app-surface\);/
    )
    expect(styles).toMatch(
      /\.mobile-contact-surface > \.chat-contacts \{[^}]*width: min\(100%, 720px\);[^}]*margin-inline: auto;/
    )
  })
})
