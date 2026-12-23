import { describe, expect, it, vi } from "vitest"

// The first KaTeX chunk fetch fails (a dropped connection or a stale deploy);
// the next one succeeds.
const { attempts } = vi.hoisted(() => ({ attempts: { count: 0 } }))
vi.mock("katex", () => {
  attempts.count++
  if (attempts.count === 1) throw new Error("chunk fetch failed")
  return { default: { renderToString: (tex: string) => `<b>${tex}</b>` } }
})
vi.mock("katex/dist/katex.min.css", () => ({}))
vi.mock("@/styles/math.css", () => ({}))

import { loadMathRenderer, mathRendererReady } from "./markdownMath"

describe("loadMathRenderer", () => {
  it("retries after a failed load instead of caching the failure", async () => {
    await expect(loadMathRenderer()).rejects.toThrow()
    expect(mathRendererReady()).toBe(false)

    await loadMathRenderer()
    expect(mathRendererReady()).toBe(true)
  })
})
