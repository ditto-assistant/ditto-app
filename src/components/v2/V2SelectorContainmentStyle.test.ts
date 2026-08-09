import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

function ruleFor(selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return (
    styles.match(new RegExp(`${escapedSelector}\\s*\\{[^}]+\\}`, "s"))?.[0] ??
    ""
  )
}

describe("V2 mobile selector containment style contract", () => {
  it("keeps bounded segmented controls inside their available width", () => {
    const segmentedRule = ruleFor(".v2-segmented-group")

    expect(segmentedRule).toContain("display: grid")
    expect(segmentedRule).toContain("width: 100%")
    expect(segmentedRule).toContain("min-width: 0")
    expect(segmentedRule).toContain("grid-auto-columns: minmax(0, 1fr)")
    expect(segmentedRule).toContain("overflow: hidden")
  })

  it("contains the chat-folder rail locally", () => {
    const railRule = ruleFor(".v2-source-filters")

    expect(railRule).toContain("width: 100%")
    expect(railRule).toContain("max-width: 100%")
    expect(railRule).toContain("min-width: 0")
    expect(railRule).toContain("overflow-x: auto")
    expect(railRule).toContain("overscroll-behavior-x: contain")
  })

  it("contains the current memory dropdown inside its available width", () => {
    const contextRule = ruleFor(".v2-workspace-context")
    const triggerRule = ruleFor(".v2-workspace-trigger")

    expect(contextRule).toContain("width: 100%")
    expect(contextRule).toContain("max-width: 100%")
    expect(contextRule).toContain("min-width: 0")
    expect(triggerRule).toContain("width: 100%")
    expect(triggerRule).toContain("min-width: 0")
  })
})
