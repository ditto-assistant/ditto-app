import type { User } from "firebase/auth"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  ConfirmCancelledError,
  setConfirmIdentityHandler,
  withConfirmation,
  withConfirmationResult,
} from "@/lib/confirmIdentity"
import { DittoHTTPError } from "@/types/errors"

const active = vi.hoisted(() => ({ user: null as unknown }))
vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => ({ currentUser: active.user }),
}))

const refused = new DittoHTTPError(428, "HTTP 428", {
  payload: { code: "recent_sign_in_required" },
})
const old = { uid: "a" } as User
const fresh = { uid: "a", fresh: true } as unknown as User
let unregister = () => {}
const answer = (user: User | null) => {
  const ask = vi.fn(async () => user && { user, passkeyProof: "proof" })
  unregister = setConfirmIdentityHandler(ask)
  return ask
}
beforeEach(() => {
  active.user = old
})
afterEach(() => unregister())

describe("withConfirmation", () => {
  it("asks nothing when the server doesn't", async () => {
    const ask = answer(fresh)
    await expect(
      withConfirmation("account:merge", async () => "done")
    ).resolves.toBe("done")
    expect(ask).not.toHaveBeenCalled()
  })

  it("repeats the step once, as the user who confirmed", async () => {
    const ask = answer(fresh)
    const step = vi
      .fn<(user?: User) => Promise<string>>()
      .mockRejectedValueOnce(refused)
      .mockResolvedValueOnce("done")
    await expect(withConfirmation("account:merge", step, old)).resolves.toBe(
      "done"
    )
    expect(ask).toHaveBeenCalledExactlyOnceWith(old, "account:merge")
    expect(step.mock.calls).toEqual([[old], [fresh, "proof"]])
  })

  it("keeps to the account that was active at the start", async () => {
    const ask = vi.fn(async () => {
      active.user = { uid: "b" }
      return { user: fresh }
    })
    unregister = setConfirmIdentityHandler(ask)
    const step = vi
      .fn<(user?: User) => Promise<string>>()
      .mockRejectedValueOnce(refused)
      .mockResolvedValueOnce("done")
    await withConfirmation("account:merge", step)
    expect(step.mock.calls).toEqual([[old], [fresh, undefined]])
  })

  it("never runs the step for another account than the one asked for", async () => {
    answer({ uid: "b" } as User)
    const step = vi.fn(async () => {
      throw refused
    })
    await expect(withConfirmation("account:merge", step, old)).rejects.toThrow(
      ConfirmCancelledError
    )
    expect(step).toHaveBeenCalledOnce()
  })

  it("never asks twice for one step", async () => {
    const ask = answer(fresh)
    const step = vi.fn(async () => {
      throw refused
    })
    await expect(withConfirmation("account:merge", step)).rejects.toBe(refused)
    expect(ask).toHaveBeenCalledOnce()
    expect(step).toHaveBeenCalledTimes(2)
  })

  it("stops when the person closes the dialog", async () => {
    answer(null)
    const step = vi.fn(async () => {
      throw refused
    })
    await expect(withConfirmation("account:merge", step)).rejects.toThrow(
      ConfirmCancelledError
    )
    expect(step).toHaveBeenCalledOnce()
  })

  it("passes other errors on, and the refusal when nothing can ask", async () => {
    const other = new Error("offline")
    const ask = answer(fresh)
    const fail = (error: Error) => async () => {
      throw error
    }
    await expect(withConfirmation("account:merge", fail(other))).rejects.toBe(
      other
    )
    expect(ask).not.toHaveBeenCalled()
    unregister()
    await expect(withConfirmation("account:merge", fail(refused))).rejects.toBe(
      refused
    )
  })

  it("shows the refusal when the dialog can't open", async () => {
    unregister = setConfirmIdentityHandler(async () => {
      throw new Error("chunk missing")
    })
    await expect(
      withConfirmation("account:merge", async () => {
        throw refused
      })
    ).rejects.toBe(refused)
  })

  it("works for calls that return their error", async () => {
    answer(fresh)
    const step = vi
      .fn()
      .mockResolvedValueOnce({ err: refused })
      .mockResolvedValueOnce({ ok: 1 })
    await expect(
      withConfirmationResult("account:merge", step, old)
    ).resolves.toEqual({ ok: 1 })
    unregister()
    answer(null)
    const cancelled = await withConfirmationResult(
      "account:merge",
      async () => ({
        err: refused,
      })
    )
    expect(cancelled.err).toBeInstanceOf(ConfirmCancelledError)
  })
})
