import {
  createMemo,
  createProjection,
  createRoot,
  createSignal,
  flush,
  isPending,
} from "solid-js"
import { expect, it } from "vitest"

it.each([false, true])(
  "settles unchanged projection leaves when an async source changes=%s",
  async (changes) => {
    let resolve!: (value: number) => void
    const flight = () => new Promise<number>((done) => (resolve = done))
    const state = createRoot((dispose) => {
      const [version, setVersion] = createSignal(0)
      const source = createMemo(() => {
        version()
        return flight()
      })
      const metadata = createProjection(
        (draft) => {
          draft.version = source()
          draft.status = "success"
        },
        { version: 0, status: "success" }
      )
      const status = createMemo(() => metadata.status)
      const value = createMemo(() => metadata.version)
      return { dispose, status, value, setVersion }
    })
    try {
      resolve(1)
      await Promise.resolve()
      flush()
      expect(state.status()).toBe("success")
      expect(state.value()).toBe(1)

      state.setVersion(1)
      flush()
      expect(isPending(state.status)).toBe(true)
      resolve(changes ? 2 : 1)
      await Promise.resolve()
      flush()

      expect(isPending(state.status)).toBe(false)
      expect(isPending(state.value)).toBe(false)
      expect(state.status()).toBe("success")
      expect(state.value()).toBe(changes ? 2 : 1)
    } finally {
      state.dispose()
    }
  }
)

it("keeps a projection pending until both async sources settle", async () => {
  let resolveA!: (value: number) => void
  let resolveB!: (value: number) => void
  const state = createRoot((dispose) => {
    const [version, setVersion] = createSignal(0)
    const a = createMemo(() => {
      version()
      return new Promise<number>((resolve) => (resolveA = resolve))
    })
    const b = createMemo(() => {
      version()
      return new Promise<number>((resolve) => (resolveB = resolve))
    })
    const metadata = createProjection(
      (draft) => {
        draft.total = a() + b()
      },
      { total: 0 }
    )
    const total = createMemo(() => metadata.total)
    return { dispose, total, setVersion }
  })
  try {
    resolveA(1)
    resolveB(2)
    await Promise.resolve()
    flush()
    expect(state.total()).toBe(3)

    state.setVersion(1)
    flush()
    resolveA(1)
    await Promise.resolve()
    flush()
    expect(isPending(state.total)).toBe(true)

    resolveB(2)
    await Promise.resolve()
    flush()
    expect(isPending(state.total)).toBe(false)
    expect(state.total()).toBe(3)
  } finally {
    state.dispose()
  }
})
