import { describe, expect, it } from "vitest"
import { resolveHomeConcept } from "./homeConcept"

function memory() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  }
}

describe("resolveHomeConcept", () => {
  it("is off unless asked for", () => {
    expect(resolveHomeConcept("", memory())).toBe(false)
    expect(resolveHomeConcept("?homeConcept=1", memory())).toBe(false)
  })

  it("remembers the concept for the tab and turns it off again", () => {
    const storage = memory()
    expect(resolveHomeConcept("?homeConcept=constellation", storage)).toBe(true)
    expect(resolveHomeConcept("", storage)).toBe(true)
    expect(resolveHomeConcept("?homeConcept=0", storage)).toBe(false)
    expect(resolveHomeConcept("", storage)).toBe(false)
  })
})
