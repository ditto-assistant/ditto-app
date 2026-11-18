import { createMemo, createRoot, createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

import { createLazyRead, resetLazyReadStats } from "./lazyRead"

describe("createLazyRead", () => {
  afterEach(() => resetLazyReadStats())

  // DITTO-2860: RecalledMemories keys its /recall read on component props.
  // Reading one runs a parent's prop getter, and a conditional JSX prop
  // creates a memo on access. Solid refuses to create a memo inside an
  // effect callback, so a read that re-ran the key there crashed the chat
  // feed (dev) the moment "Recalled N memories" was opened in the audit
  // dialog, and the read never started.
  it("never calls the key inside the effect callback", async () => {
    const fetcher = vi.fn(async (key: string) => `value for ${key}`)
    const [open, setOpen] = createSignal(false)
    const { read, dispose } = createRoot((dispose) => ({
      dispose,
      read: createLazyRead(
        () => {
          if (!open()) return undefined
          // Stand-in for a conditional prop getter: creates a memo per read.
          return createMemo(() => "pair-1")()
        },
        (key) => key,
        (key) => fetcher(key)
      ),
    }))
    try {
      setOpen(true)
      expect(() => flush()).not.toThrow()
      await vi.waitFor(() => expect(read.value()).toBe("value for pair-1"))
      expect(fetcher).toHaveBeenCalledTimes(1)
      expect(fetcher).toHaveBeenCalledWith("pair-1")
      expect(read.valueId()).toBe("pair-1")
    } finally {
      dispose()
    }
  })
})
