import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

const ruleBody = (selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return styles.match(new RegExp(`${escaped} \\{([\\s\\S]*?)\\}`))?.[1] ?? ""
}

describe("V2 notification dismiss layout", () => {
  it("reserves a separate trailing column for durable notification actions", () => {
    expect(ruleBody(".v2-notification-item.is-dismissible")).toContain(
      "grid-template-columns: minmax(0, 1fr) 44px"
    )
  })

  it("keeps the visible dismiss action at the mobile touch minimum", () => {
    const dismissRule = ruleBody(".v2-notification-dismiss")

    expect(dismissRule).toContain("width: 44px")
    expect(dismissRule).toContain("height: 44px")
    expect(dismissRule).not.toContain("opacity: 0")
    expect(dismissRule).not.toContain("position: absolute")
  })
})
