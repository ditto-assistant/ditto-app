import {
  createMemo,
  createRoot,
  createSignal,
  flush,
  NotReadyError,
} from "solid-js"
import { expect, it } from "vitest"

/**
 * DITTO-2529: when one of several async sources a node waits on settles,
 * Solid's settle walk visits every dependent and marks it as still waiting
 * on the remaining source. Unpatched, that built a fresh NotReadyError per
 * dependent per settle wave: in a space with hundreds of Router sessions
 * the drill-in into an endpoint spent ~1.6 s (4x CPU) inside the Error
 * constructor alone. The patched runtime
 * (patches/@solidjs%2Fsignals@2.0.0-rc.19.patch) shares one marker per
 * source, as notifyStatus already does for the dependents it propagates to.
 *
 * Both runtimes' NotReadyError constructors assign `this.source`, so a
 * setter on the prototype counts constructions without reaching into
 * Solid's internals.
 */
async function countNotReadyErrors(
  run: () => Promise<void> | void
): Promise<number> {
  let built = 0
  Object.defineProperty(NotReadyError.prototype, "source", {
    configurable: true,
    set(this: NotReadyError, value: unknown) {
      built++
      Object.defineProperty(this, "source", {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      })
    },
  })
  try {
    await run()
  } finally {
    delete (NotReadyError.prototype as { source?: unknown }).source
  }
  return built
}

it("does not build a NotReadyError per dependent when one source settles", async () => {
  const resolvers: Record<"a" | "b", (value: number) => void> = {
    a: () => {},
    b: () => {},
  }
  const N = 300
  const state = createRoot((dispose) => {
    const [aVersion, setA] = createSignal(0)
    const [bVersion, setB] = createSignal(0)
    const a = createMemo(() => {
      aVersion()
      return new Promise<number>((resolve) => (resolvers.a = resolve))
    })
    const b = createMemo(() => {
      bVersion()
      return new Promise<number>((resolve) => (resolvers.b = resolve))
    })
    const x = createMemo(() => a())
    const y = createMemo(() => b())
    // Rows that read both, plus a second layer of readers, as a sidebar does.
    const rows = Array.from({ length: N }, () => createMemo(() => x() + y()))
    const readers = rows.map((row) => createMemo(() => row() * 2))
    return { dispose, setA, setB, readers }
  })
  try {
    flush()
    resolvers.a(1)
    resolvers.b(2)
    await Promise.resolve()
    flush()
    expect(state.readers[0]()).toBe(6)

    // B goes pending first, then A: every row now waits on both, last on A.
    state.setB(1)
    flush()
    state.setA(1)
    flush()

    // A lands; every row is still waiting on B.
    const constructed = await countNotReadyErrors(async () => {
      resolvers.a(1)
      await Promise.resolve()
      flush()
    })

    // One shared marker for B, not one per row and reader (2 × 300).
    expect(constructed).toBeLessThan(N / 10)

    resolvers.b(2)
    await Promise.resolve()
    flush()
    expect(state.readers[N - 1]()).toBe(6)
  } finally {
    state.dispose()
  }
})
