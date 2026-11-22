import { describe, expect, it } from "vitest"
import { resolveHomeMainConcept } from "./homeMainConcept"

function memory() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  }
}

describe("resolveHomeMainConcept", () => {
  it("is off unless asked for", () => {
    expect(resolveHomeMainConcept("", memory())).toBe(false)
    expect(resolveHomeMainConcept("?homeConcept=1", memory())).toBe(false)
  })

  it("remembers the concept for the tab and turns it off again", () => {
    const storage = memory()
    expect(resolveHomeMainConcept("?homeConcept=main", storage)).toBe(true)
    expect(resolveHomeMainConcept("", storage)).toBe(true)
    expect(resolveHomeMainConcept("?homeConcept=0", storage)).toBe(false)
    expect(resolveHomeMainConcept("", storage)).toBe(false)
  })

  it("is switched off by choosing another concept", () => {
    const storage = memory()
    resolveHomeMainConcept("?homeConcept=main", storage)
    expect(resolveHomeMainConcept("?homeConcept=constellation", storage)).toBe(
      false
    )
    expect(resolveHomeMainConcept("", storage)).toBe(false)
  })

  it("works without storage", () => {
    expect(resolveHomeMainConcept("?homeConcept=main")).toBe(true)
  })
})
