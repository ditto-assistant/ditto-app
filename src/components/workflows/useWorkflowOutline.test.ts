import { flush } from "solid-js"
import { createRoot, createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { OutlineBlock, RecipeWriteSpec } from "@/api/recipes"

const outlineRecipe = vi.hoisted(() => vi.fn())
vi.mock("@/api/recipes", async (original) => ({
  ...(await original<typeof import("@/api/recipes")>()),
  outlineRecipe,
}))

import { useWorkflowOutline } from "./useWorkflowOutline"

const blockOf = (id: string): OutlineBlock => ({
  id,
  kind: "do",
  parts: [{ text: id, slot: "" }],
  detail: "",
  step: "",
  stepNo: 1,
  field: "",
  children: [],
})
const specOf = (goal: string) =>
  ({
    name: "Recap",
    description: "",
    steps: [{ name: "Step 1", kind: "agentic", goal }],
    edges: [],
    inputSchema: [],
  }) as unknown as RecipeWriteSpec

function mount(uid?: string) {
  const [userId, setUserId] = createSignal(uid)
  const [spec, setSpec] = createSignal<RecipeWriteSpec | null>(specOf("one"))
  let dispose = () => {}
  const outline = createRoot((d) => {
    dispose = d
    return useWorkflowOutline({ userId, spec, planned: () => [] })
  })
  return { outline, setUserId, setSpec, dispose }
}

beforeEach(() => {
  vi.useFakeTimers()
  outlineRecipe.mockReset()
})
afterEach(() => vi.useRealTimers())

describe("useWorkflowOutline", () => {
  it("reads the outline once the person is known, for steps already there", async () => {
    outlineRecipe.mockResolvedValue({ ok: [blockOf("read")] })
    const h = mount(undefined)

    await vi.advanceTimersByTimeAsync(600)
    flush()

    flush()
    expect(outlineRecipe).not.toHaveBeenCalled()

    h.setUserId("u1")
    flush()

    await vi.advanceTimersByTimeAsync(600)
    flush()

    flush()
    expect(outlineRecipe).toHaveBeenCalledTimes(1)

    flush()
    expect(h.outline.blocks().map((b) => b.id)).toEqual(["read"])
    h.dispose()
  })

  it("reads again for another person, and never shows the last person's reading", async () => {
    outlineRecipe.mockResolvedValueOnce({ ok: [blockOf("first")] })
    const h = mount("u1")

    await vi.advanceTimersByTimeAsync(600)
    flush()

    flush()
    expect(h.outline.blocks().map((b) => b.id)).toEqual(["first"])
    outlineRecipe.mockResolvedValueOnce({ ok: [blockOf("second")] })

    h.setUserId("u2")
    flush()

    flush()
    expect(h.outline.blocks()).toEqual([])

    await vi.advanceTimersByTimeAsync(600)
    flush()

    flush()
    expect(outlineRecipe).toHaveBeenCalledTimes(2)

    flush()
    expect(h.outline.blocks().map((b) => b.id)).toEqual(["second"])
    h.dispose()
  })

  it("is the plan's only while the steps are the ones it was written for", async () => {
    outlineRecipe.mockResolvedValue({ ok: [blockOf("read")] })
    const h = mount("u1")

    h.outline.adopt([blockOf("planned")])
    flush()

    flush()
    expect(h.outline.fromPlan()).toBe(true)

    h.setSpec(specOf("two"))
    flush()

    // The last outline stays up while the new reading is on its way, but it
    // is no longer the plan's.

    flush()
    expect(h.outline.fromPlan()).toBe(false)

    flush()
    expect(h.outline.blocks().map((b) => b.id)).toEqual(["planned"])

    await vi.advanceTimersByTimeAsync(600)
    flush()

    flush()
    expect(h.outline.blocks().map((b) => b.id)).toEqual(["read"])
    // Back to the steps the plan was written for: the plan stands again.

    h.setSpec(specOf("one"))
    flush()

    flush()
    expect(h.outline.fromPlan()).toBe(true)

    flush()
    expect(h.outline.blocks().map((b) => b.id)).toEqual(["planned"])
    h.dispose()
  })

  it("shows no outline of other steps when the reading fails", async () => {
    outlineRecipe.mockResolvedValue({ err: "offline" })
    const h = mount("u1")

    h.outline.adopt([blockOf("planned")])
    flush()

    h.setSpec(specOf("two"))
    flush()

    await vi.advanceTimersByTimeAsync(600)
    flush()

    flush()
    expect(h.outline.blocks()).toEqual([])
    h.dispose()
  })

  it("is pending only until the first reading arrives or fails", async () => {
    outlineRecipe.mockResolvedValueOnce({ ok: [blockOf("read")] })
    const h = mount("u1")
    flush()
    expect(h.outline.pending()).toBe(true)
    await vi.advanceTimersByTimeAsync(600)
    flush()
    expect(h.outline.pending()).toBe(false)
    h.dispose()

    outlineRecipe.mockResolvedValue({ err: "offline" })
    const failed = mount("u1")
    flush()
    expect(failed.outline.pending()).toBe(true)
    await vi.advanceTimersByTimeAsync(600)
    flush()
    expect(failed.outline.pending()).toBe(false)
    // The steps are on the page by then: a change to them hides nothing.
    failed.setSpec(specOf("two"))
    flush()
    expect(failed.outline.pending()).toBe(false)
    failed.dispose()
  })
})
