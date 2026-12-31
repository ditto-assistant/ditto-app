import { flush } from "solid-js"
import { createRoot, createSignal } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const auth = vi.hoisted(() => ({ user: () => ({ uid: "u1" }) }))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => auth.user() }),
}))

import { useFormDraft } from "./useFormDraft"

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
beforeEach(() => {
  auth.user = () => ({ uid: "u1" })
})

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
  const onDraftLeft = vi.fn()
  const dispose = createRoot((d) => {
    draft = useFormDraft<Spec, { id: string }>({
      create,
      update,
      onDraftLeft,
      debounceMs: overrides?.debounceMs ?? 800,
      maxWaitMs: overrides?.maxWaitMs ?? 0,
    })
    return d
  })
  return { create, update, draft, dispose, onDraftLeft }
}

describe("useFormDraft", () => {
  it("creates once then updates with the latest content", async () => {
    const { create, update, draft, dispose } = setup({ debounceMs: 30 })
    for (const goal of ["a", "ab", "abc"]) {
      draft.autosave({ goal })
      flush()
      await sleep(5)
    }
    await sleep(50)
    draft.autosave({ goal: "final and quite a bit longer than before, yes" })
    flush()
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
    flush()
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

  it.each(["flush", "stop"] as const)(
    "%s() saves an edit made while an earlier save is still on its way",
    async (settle) => {
      const { update, draft, dispose } = setup({ debounceMs: 10 })
      draft.setDraftId("d1")
      flush()
      let land!: () => void
      update.mockImplementationOnce(
        (_u, _id, spec) =>
          new Promise((done) => {
            land = () => done({ ok: { id: "d1", ...spec } })
          })
      )
      draft.autosave({ goal: "first" })
      await sleep(30)
      expect(update).toHaveBeenCalledTimes(1)
      draft.autosave({ goal: "second" })
      const settled = draft[settle]()
      land()
      await settled
      flush()
      expect(update.mock.calls.map((call) => call[2].goal)).toEqual([
        "first",
        "second",
      ])
      expect(draft.pending()).toBe(false)
      // Nothing is left to land after the caller moved on.
      await sleep(30)
      expect(update).toHaveBeenCalledTimes(2)
      dispose()
    }
  )

  it("maxWait forces a save during long uninterrupted typing", async () => {
    // Debounce longer than maxWait, and keep typing faster than the debounce so
    // the trailing edge never fires on its own — only maxWait can save.
    const { create, draft, dispose } = setup({
      debounceMs: 500,
      maxWaitMs: 60,
    })
    for (let i = 0; i < 10; i++) {
      draft.autosave({ goal: "x".repeat(i + 1) })
      flush()
      await sleep(20) // < debounce, so trailing keeps resetting
    }
    // ~200ms elapsed of continuous typing; maxWait (60ms) should have fired.
    expect(create).toHaveBeenCalledTimes(1)
    dispose()
  })

  it("stop flushes the last edit before promotion and freezes later draft writes", async () => {
    const { create, update, draft, dispose } = setup({ debounceMs: 20 })
    draft.autosave({ goal: "final content" })
    flush()
    expect(draft.pending()).toBe(true)
    expect(await draft.stop()).toBe("d1")
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][1]).toMatchObject({
      goal: "final content",
      status: "draft",
    })
    expect(draft.pending()).toBe(false)
    draft.autosave({ goal: "must not overwrite promoted row" })
    flush()
    await sleep(40)
    expect(update).not.toHaveBeenCalled()
    draft.resume()
    draft.autosave({ goal: "retry after failed submit" })
    flush()
    await draft.flush()
    expect(update).toHaveBeenCalledWith(
      "u1",
      "d1",
      expect.objectContaining({ goal: "retry after failed submit" })
    )
    dispose()
  })

  it("serializes a last update after an in-flight create without duplicate drafts", async () => {
    const { create, update, draft, dispose } = setup({ debounceMs: 20 })
    let finish!: (value: { ok: { id: string; goal: string } }) => void
    create.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    draft.autosave({ goal: "first" })
    flush()
    const first = draft.flush()
    await Promise.resolve()
    draft.autosave({ goal: "last" })
    flush()
    const final = draft.flush()
    finish({ ok: { id: "d1", goal: "first" } })
    await Promise.all([first, final])
    expect(create).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith(
      "u1",
      "d1",
      expect.objectContaining({ goal: "last" })
    )
    expect(draft.pending()).toBe(false)
    dispose()
  })

  it("never writes a queued old form into a newly signed-in account", async () => {
    const [user, setUser] = createSignal({ uid: "u1" })
    auth.user = user
    const { create, update, draft, dispose } = setup()
    draft.autosave({ goal: "belongs to u1" })
    flush()
    setUser({ uid: "u2" })
    flush()
    await draft.flush()
    draft.resume()
    draft.autosave({ goal: "old form after account switch" })
    flush()
    await draft.flush()
    expect(create).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
    dispose()
  })

  it("forgets the last account's refusal when the account changes", async () => {
    const [user, setUser] = createSignal({ uid: "u1" })
    auth.user = user
    const { create, draft, dispose } = setup()
    const refusal = new Error("limit")
    create.mockResolvedValueOnce({ err: refusal } as never)
    draft.autosave({ goal: "first" })
    flush()
    await draft.flush()
    flush()
    expect(draft.lastRefusal()).toBe(refusal)
    setUser({ uid: "u2" })
    flush()
    expect(draft.lastRefusal()).toBeNull()
    dispose()
  })

  it("ignores the ID of a create that returns after the account has changed", async () => {
    const [user, setUser] = createSignal({ uid: "u1" })
    auth.user = user
    const { create, update, draft, dispose } = setup()
    let finish!: (value: { ok: { id: string; goal: string } }) => void
    create.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    draft.autosave({ goal: "first" })
    flush()
    const pending = draft.flush()
    await Promise.resolve()
    setUser({ uid: "u2" })
    flush()
    finish({ ok: { id: "old-account-draft", goal: "first" } })
    await pending
    expect(draft.draftId()).toBeNull()
    expect(update).not.toHaveBeenCalled()
    dispose()
  })

  it.each(["account change", "disposal"])(
    "rejects stop after %s instead of letting a caller promote or create in a new scope",
    async (reason) => {
      const [user, setUser] = createSignal({ uid: "u1" })
      auth.user = user
      const { create, draft, dispose } = setup()
      let finish!: (value: { ok: { id: string; goal: string } }) => void
      create.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          })
      )
      draft.autosave({ goal: "last edit before submit" })
      flush()
      const promote = vi.fn()
      const submit = draft.stop().then(promote)
      const rejected = expect(submit).rejects.toThrow(
        "form is no longer active"
      )
      await Promise.resolve()
      if (reason === "account change") {
        setUser({ uid: "u2" })
        flush()
      } else dispose()
      finish({ ok: { id: "old-draft", goal: "last edit before submit" } })
      await rejected
      expect(promote).not.toHaveBeenCalled()
      if (reason === "account change") dispose()
    }
  )

  describe("onDraftLeft", () => {
    const saveNow = async (
      draft: ReturnType<typeof setup>["draft"],
      goal: string
    ) => {
      draft.autosave({ goal })
      flush()
      await draft.flush()
      flush()
    }

    it("reports once, on close, a draft changed after it was created", async () => {
      const { draft, dispose, onDraftLeft } = setup()
      await saveNow(draft, "a step")
      await saveNow(draft, "a step and a name")
      await saveNow(draft, "a step and another name")
      expect(onDraftLeft).not.toHaveBeenCalled()
      dispose()
      await sleep(0)
      expect(onDraftLeft).toHaveBeenCalledTimes(1)
    })

    it("stays quiet when nothing changed after the create", async () => {
      const { draft, dispose, onDraftLeft } = setup()
      await saveNow(draft, "a step")
      dispose()
      await sleep(0)
      expect(onDraftLeft).not.toHaveBeenCalled()
    })

    it("stays quiet when the draft was handed to a submit", async () => {
      const { draft, dispose, onDraftLeft } = setup()
      await saveNow(draft, "a step")
      await saveNow(draft, "a step and a name")
      await draft.stop()
      dispose()
      await sleep(0)
      expect(onDraftLeft).not.toHaveBeenCalled()
    })

    it("reports a save that lands after the form closed", async () => {
      const { draft, dispose, update, onDraftLeft } = setup()
      await saveNow(draft, "a step")
      const started = Promise.withResolvers<void>()
      const landed = Promise.withResolvers<{ ok: { id: string } & Spec }>()
      update.mockImplementationOnce(() => {
        started.resolve()
        return landed.promise
      })
      draft.autosave({ goal: "a step and a name" })
      flush()
      const saving = draft.flush()
      await started.promise
      dispose()
      await sleep(0)
      expect(onDraftLeft).not.toHaveBeenCalled()
      landed.resolve({ ok: { id: "d1", goal: "a step and a name" } })
      await saving
      await sleep(0)
      expect(onDraftLeft).toHaveBeenCalledTimes(1)
    })
  })
})
