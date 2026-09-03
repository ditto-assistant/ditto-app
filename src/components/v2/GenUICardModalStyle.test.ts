import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

const ruleBody = (selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return styles.match(new RegExp(`${escaped} \\{([\\s\\S]*?)\\}`))?.[1] ?? ""
}

describe("Ask User modal layout", () => {
  it("anchors the overlay to the chat stage above the composer", () => {
    const overlay = ruleBody(".v2-card-modal-overlay")

    expect(overlay).toContain("position: absolute")
    expect(overlay).toContain("align-items: flex-end")
    expect(overlay).not.toContain("position: fixed")
  })

  it("keeps huge cards bounded and scrollable instead of taking the viewport", () => {
    const huge = ruleBody('.v2-card-modal[data-size="huge"]')
    const body = ruleBody(".v2-card-modal-body")

    expect(huge).toContain("max-height: calc(100% - 16px)")
    expect(huge).not.toContain("100dvh")
    expect(body).toContain("overflow-y: auto")
    expect(body).toContain("overscroll-behavior: contain")
  })
})
