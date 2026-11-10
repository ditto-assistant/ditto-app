import { createRoot, createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import { retainedQueryData } from "./retainedQueryData"

type Rows = { rows: string[] }

// Signals are created outside any owner; the owned scope only builds the
// retained value, since Solid 2 forbids writes inside an owned scope.
const [uid, setUID] = createSignal<string | undefined>("alice")
const [data, setData] = createSignal<Rows | undefined>()
const [success, setSuccess] = createSignal(false)
const query = {
  get data() {
    return data()
  },
  get isSuccess() {
    return success()
  },
  isRefetchError: false,
  isPlaceholderData: false,
  dataUpdatedAt: 0,
  error: undefined,
}

let dispose = () => {}
function mount(initial: Rows) {
  setUID("alice")
  setData(initial)
  setSuccess(true)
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

  it("keeps the last value through a same-account reset", () => {
    const value = mount({ rows: ["a"] })
    flush()
    setSuccess(false)
    flush()
    expect(value()).toEqual({ rows: ["a"] })
  })
})
