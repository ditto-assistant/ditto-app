import { createRoot, createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import { useMentionFileTerm } from "./useMentionFileTerm"

afterEach(() => {
  vi.useRealTimers()
})
it("keeps the catalog stable during typing and cancels pending searches on close", () => {
  vi.useFakeTimers()
  const [query, setQuery] = createSignal("")
  const [open, setOpen] = createSignal(true)
  const stop = createRoot((dispose) => {
    const term = useMentionFileTerm(query, open)
    return { dispose, term }
  })
  try {
    flush()
    for (const q of ["d", "di", "dit", "ditto "]) {
      setQuery(q)
      flush()
      vi.advanceTimersByTime(40)
      flush()
      expect(stop.term()).toBe("")
    }
    vi.advanceTimersByTime(110)
    flush()
    expect(stop.term()).toBe("ditto")
    setQuery("ditto-app")
    flush()
    expect(stop.term()).toBe("ditto")
    setOpen(false)
    flush()
    vi.advanceTimersByTime(200)
    flush()
    setOpen(true)
    flush()
    expect(stop.term()).toBe("")
    setQuery("")
    flush()
    vi.advanceTimersByTime(200)
    flush()
    expect(stop.term()).toBe("")
  } finally {
    stop.dispose()
  }
})
