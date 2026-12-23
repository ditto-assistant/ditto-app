import { createRoot, createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import { retainedQueryData } from "./retainedQueryData"

type Rows = { rows: string[] }

// Signals are created outside any owner; the owned scope only builds the
// retained value, since Solid 2 forbids writes inside an owned scope.
const [uid, setUID] = createSignal<string | undefined>("alice")
const [data, setData] = createSignal<Rows | undefined>()
const [success, setSuccess] = createSignal(false)
const [updatedAt, setUpdatedAt] = createSignal(0)
const query = {
  get data() {
    return data()
  },
  get isSuccess() {
    return success()
  },
  isRefetchError: false,
  isPlaceholderData: false,
  get dataUpdatedAt() {
    return updatedAt()
  },
  error: undefined,
}

let dispose = () => {}
function mount(initial: Rows, at = 0) {
  setUID("alice")
  setData(initial)
  setSuccess(true)
  setUpdatedAt(at)
  flush()
  return createRoot((done) => {
    dispose = done
    return retainedQueryData(uid, query)
  })
}
afterEach(() => dispose())

describe("retainedQueryData", () => {
  it("never republishes the previous account's data after an account switch", () => {
    const value = mount({ rows: ["alice's workflow"] })
    flush()
    expect(value()).toEqual({ rows: ["alice's workflow"] })

    // The query still reports success with Alice's rows (reconciled in place)
    // when the account changes to Bob.
    setUID("bob")
    flush()
    expect(value()).toBeUndefined()

    // Bob's own answer is published as soon as it arrives.
    setData({ rows: ["bob's workflow"] })
    flush()
    expect(value()).toEqual({ rows: ["bob's workflow"] })
  })

  it("publishes an identical payload for a new scope once it settles (e.g. two empty spaces)", () => {
    const value = mount({ rows: [] }, 1000)
    flush()
    expect(value()).toEqual({ rows: [] })

    // Switching scopes clears the retained value immediately while stale data
    // from the previous scope is still present on the same snapshot.
    setUID("alice:app_work_alice")
    flush()
    expect(value()).toBeUndefined()

    // Once the new scope settles with its own empty list (new timestamp), it
    // publishes instead of staying stuck on Loading.
    setSuccess(false)
    flush()
    setData({ rows: [] })
    setUpdatedAt(2000)
    setSuccess(true)
    flush()
    expect(value()).toEqual({ rows: [] })

    // Switching back to a previously cached scope with the same empty payload
    // also publishes immediately because its dataUpdatedAt differs.
    setUID("alice:")
    setUpdatedAt(1000)
    flush()
    expect(value()).toEqual({ rows: [] })
  })

  it("still suppresses stale data across rapid back-to-back scope switches", () => {
    const value = mount({ rows: ["space A"] }, 1000)
    flush()
    expect(value()).toEqual({ rows: ["space A"] })

    // Rapid switch A -> B -> C before B settles keeps suppressing A's snapshot.
    setUID("alice:space-b")
    flush()
    expect(value()).toBeUndefined()

    setUID("alice:space-c")
    flush()
    expect(value()).toBeUndefined()

    // Once C settles with its own payload, it publishes.
    setData({ rows: ["space C"] })
    setUpdatedAt(2000)
    flush()
    expect(value()).toEqual({ rows: ["space C"] })
  })

  it("keeps the last value through a same-account reset", () => {
    const value = mount({ rows: ["a"] })
    flush()
    setSuccess(false)
    flush()
    expect(value()).toEqual({ rows: ["a"] })
  })
})
