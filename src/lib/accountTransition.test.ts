import { describe, expect, it, vi } from "vitest"
import {
  registerAccountTransitionParticipant,
  runAccountTransition,
} from "./accountTransition"

describe("account transition", () => {
  it("keeps the old principal until composition ends, then isolates before switching", async () => {
    let composing = true
    let finish!: () => void
    let principal = "old"
    let visible = "old draft"
    const remove = registerAccountTransitionParticipant({
      waitUntilReady: () =>
        composing
          ? new Promise<void>((resolve) => (finish = resolve))
          : Promise.resolve(),
      ready: () => !composing,
      isolate: () => {
        const previous = visible
        visible = ""
        return () => {
          visible = previous
        }
      },
    })
    try {
      const switched = runAccountTransition(() => {
        expect(visible).toBe("")
        principal = "new"
      })
      await Promise.resolve()
      expect(principal).toBe("old")
      expect(visible).toBe("old draft")
      composing = false
      finish()
      await switched
      expect(principal).toBe("new")
      expect(visible).toBe("")
    } finally {
      remove()
    }
  })

  it("restores isolated surfaces if the switch throws", async () => {
    const restore = vi.fn()
    const remove = registerAccountTransitionParticipant({
      waitUntilReady: async () => {},
      ready: () => true,
      isolate: () => restore,
    })
    try {
      await expect(
        runAccountTransition(() => {
          throw new Error("failed")
        })
      ).rejects.toThrow("failed")
      expect(restore).toHaveBeenCalledOnce()
    } finally {
      remove()
    }
  })

  it("rechecks readiness if composition starts while it waits", async () => {
    let ready = true
    let finish!: () => void
    const isolate = vi.fn(() => () => {})
    const wait = vi.fn(() =>
      ready
        ? Promise.resolve()
        : new Promise<void>((resolve) => (finish = resolve))
    )
    const remove = registerAccountTransitionParticipant({
      waitUntilReady: wait,
      ready: () => ready,
      isolate,
    })
    try {
      const switched = runAccountTransition(() => {})
      ready = false
      await Promise.resolve()
      await Promise.resolve()
      expect(isolate).not.toHaveBeenCalled()
      ready = true
      finish()
      await switched
      expect(isolate).toHaveBeenCalledOnce()
    } finally {
      remove()
    }
  })
})
