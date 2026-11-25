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
  it("is on by default", () => {
    expect(resolveHomeMainConcept("", memory())).toBe(true)
    expect(resolveHomeMainConcept("?homeConcept=main", memory())).toBe(true)
  })

  it("remembers an opt-out for the tab and turns back on with main", () => {
    const storage = memory()
    expect(resolveHomeMainConcept("?homeConcept=0", storage)).toBe(false)
    expect(resolveHomeMainConcept("", storage)).toBe(false)
    expect(resolveHomeMainConcept("?homeConcept=main", storage)).toBe(true)
    expect(resolveHomeMainConcept("", storage)).toBe(true)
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
    expect(resolveHomeMainConcept("")).toBe(true)
    expect(resolveHomeMainConcept("?homeConcept=main")).toBe(true)
    expect(resolveHomeMainConcept("?homeConcept=0")).toBe(false)
  })
})
