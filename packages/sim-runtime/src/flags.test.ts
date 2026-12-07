import { describe, expect, it } from "vitest"

import { createFlagStore } from "./flags"

const memory = (): Storage => {
  const data = new Map<string, string>()
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, v),
  }
}

describe("createFlagStore effective()", () => {
  it("lists every registry flag with its state", () => {
    const storage = memory()
    const flags = createFlagStore({
      registry: ["a", "b"],
      storage: () => storage,
    })
    expect(flags.effective()).toEqual({ a: true, b: true })
    flags.set({ b: false })
    expect(flags.effective()).toEqual({ a: true, b: false })
  })

  it("is the overrides alone without a registry", () => {
    const storage = memory()
    const flags = createFlagStore({ storage: () => storage })
    flags.set({ x: false, y: true })
    expect(flags.effective()).toEqual({ x: false, y: true })
  })
})
