import { flush } from "solid-js"
import { createRoot } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useMemoryViewMode } from "./useMemoryViewMode"

let listeners: Set<(event: MediaQueryListEvent) => void>
let matches = false

beforeEach(() => {
  sessionStorage.clear()
  listeners = new Set()
  matches = false
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      get matches() {
        return matches
      },
      addEventListener: (
        _: string,
        listener: (event: MediaQueryListEvent) => void
      ) => listeners.add(listener),
      removeEventListener: (
        _: string,
        listener: (event: MediaQueryListEvent) => void
      ) => listeners.delete(listener),
    }))
  )
})

afterEach(() => vi.unstubAllGlobals())

const mount = () => {
  let dispose = () => {}
  const value = createRoot((ownerDispose) => {
    dispose = ownerDispose
    return useMemoryViewMode("test-memory-view")
  })
  return { value, dispose }
}

const resize = (next: boolean) => {
  matches = next
  for (const listener of listeners)
    listener({ matches: next } as MediaQueryListEvent)
}

it("follows viewport changes until the user chooses a mode", () => {
  const first = mount()
  expect(first.value[0]()).toBe("list")
  resize(true)
  flush()
  expect(first.value[0]()).toBe("map")
  first.value[1]("list")
  resize(false)
  flush()
  resize(true)
  flush()
  expect(first.value[0]()).toBe("list")
  first.dispose()
  expect(listeners.size).toBe(0)

  const second = mount()
  expect(second.value[0]()).toBe("list")
  second.dispose()
})
