import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(
  resolve("src/components/v2/V2ChatContactsSidebar.css"),
  "utf8"
)

describe("Chat directory layout", () => {
  it("uses the same avatar/name columns for agents and apps with a separate trailing touch disclosure", () => {
    expect(styles).toMatch(
      /\.v2-chat-contact-row \{[^}]*grid-template-columns: 36px minmax\(0, 1fr\) 44px;/
    )
    expect(styles).toMatch(
      /\.v2-chat-contact-group__head \{[^}]*grid-template-columns: minmax\(0, 1fr\) 44px;/
    )
    expect(styles).toMatch(
      /\.v2-chat-contact-group__head \.v2-chat-contact-row \{[^}]*grid-template-columns: 36px minmax\(0, 1fr\);/
    )
    expect(styles).toMatch(
      /\.v2-chat-contact-group__toggle \{[^}]*width: 44px;[^}]*height: 44px;/
    )
    expect(styles).not.toMatch(
      /\.v2-chat-contact-group__head \.v2-chat-contact-mark \{/
    )
  })
})
