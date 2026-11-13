import {
  createRoot,
  createSignal,
  flush,
  getOwner,
  runWithOwner,
} from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

const review = vi.hoisted(() => ({ install: vi.fn() }))
vi.mock("./feedbackReview", () => ({
  installSimulatorFeedbackReview: review.install,
}))

import { installSimulatorSnapshotController } from "./snapshotController"

type Threads = Parameters<typeof installSimulatorSnapshotController>[0]
const threads = {} as Threads

afterEach(() => review.install.mockReset())

// The review harness mounts its views under the owner the app captured at
// component setup (review f_bf44d19820ae): the controller passes it through
// as given, so an omitted owner falls back to getOwner() inside the harness
// and an explicit null stays "no owner".
describe("installSimulatorSnapshotController owner", () => {
  it("passes a captured owner, an explicit null and an omitted owner through", () => {
    createRoot((dispose) => {
      const owner = getOwner()
      installSimulatorSnapshotController(threads, owner)
      dispose()
    })
    expect(review.install.mock.calls[0][1]).not.toBeUndefined()
    expect(review.install.mock.calls[0][1]).not.toBeNull()

    installSimulatorSnapshotController(threads, null)
    expect(review.install.mock.calls[1]).toHaveLength(2)
    expect(review.install.mock.calls[1][1]).toBeNull()

    installSimulatorSnapshotController(threads)
    expect(review.install.mock.calls[2][1]).toBeUndefined()
  })

  it("an explicit null owner still mounts a working root", () => {
    // What the harness does with null: a detached root, which Solid 2
    // allows (unlike a root inside an owner-backed onSettled).
    let read: (() => number) | undefined
    let write: ((value: number) => void) | undefined
    const dispose = runWithOwner(null, () =>
      createRoot((release) => {
        const [count, setCount] = createSignal(1)
        read = count
        write = setCount
        return release
      })
    )
    write?.(2)
    flush()
    expect(read?.()).toBe(2)
    dispose?.()
  })
})
