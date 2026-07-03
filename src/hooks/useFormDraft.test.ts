import { createRoot } from "solid-js"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

import { useFormDraft } from "./useFormDraft"

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

interface Spec {
  goal: string
  status?: "draft" | "active"
}

function setup(overrides?: { debounceMs?: number; maxWaitMs?: number }) {
  const create = vi.fn(async (_u: string, spec: Spec) => ({
    ok: { id: "d1", ...spec },
  }))
  const update = vi.fn(async (_u: string, _id: string, spec: Spec) => ({
    ok: { id: "d1", ...spec },
  }))
  let draft!: ReturnType<typeof useFormDraft<Spec, { id: string }>>
  const dispose = createRoot((d) => {
    draft = useFormDraft<Spec, { id: string }>({
      create,
      update,
      debounceMs: overrides?.debounceMs ?? 800,
      maxWaitMs: overrides?.maxWaitMs ?? 0,
    })
    return d
  })
  return { create, update, draft, dispose }
}

describe("useFormDraft", () => {
  it("creates once then updates with the latest content", async () => {
    const { create, update, draft, dispose } = setup({ debounceMs: 30 })
    for (const goal of ["a", "ab", "abc"]) {
      draft.autosave({ goal })
      await sleep(5)
    }
    await sleep(50)
    draft.autosave({ goal: "final and quite a bit longer than before, yes" })
    await sleep(50)
    expect(create).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalled()
    expect(update.mock.calls.at(-1)![2].goal).toBe(
      "final and quite a bit longer than before, yes"
    )
    dispose()
  })

  it("flush() persists immediately without waiting out the debounce", async () => {
    const { create, draft, dispose } = setup({ debounceMs: 5000 })
    draft.autosave({ goal: "typed then tabbed away" })
    // Debounce is 5s; flush should not wait for it.
    await draft.flush()
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][1].goal).toBe("typed then tabbed away")
    dispose()
  })

  it("flush() is a no-op when nothing is pending", async () => {
    const { create, draft, dispose } = setup({ debounceMs: 30 })
    await draft.flush()
    expect(create).not.toHaveBeenCalled()
    dispose()
  })

  it("maxWait forces a save during long uninterrupted typing", async () => {
    // Debounce longer than maxWait, and keep typing faster than the debounce so
    // the trailing edge never fires on its own — only maxWait can save.
    const { create, draft, dispose } = setup({
      debounceMs: 500,
      maxWaitMs: 60,
    })
    for (let i = 0; i < 10; i++) {
      draft.autosave({ goal: "x".repeat(i + 1) })
      await sleep(20) // < debounce, so trailing keeps resetting
    }
    // ~200ms elapsed of continuous typing; maxWait (60ms) should have fired.
    expect(create).toHaveBeenCalledTimes(1)
    dispose()
  })
})
