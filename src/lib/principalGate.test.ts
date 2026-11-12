import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  admitPrincipal,
  bindPublishedPrincipal,
  holdPrincipal,
  notifyPrincipalChanged,
  principalTransitionPending,
} from "./principalGate"

const auth = vi.hoisted(() => ({
  currentUser: null as { uid: string } | null,
}))

vi.mock("./firebase", () => ({ getActiveAuth: () => auth }))

describe("principal gate", () => {
  let published: string | null
  let unbind: () => void
  const releases: Array<() => void> = []
  const hold = () => {
    const release = holdPrincipal()
    releases.push(release)
    return release
  }

  beforeEach(() => {
    published = "account-a"
    auth.currentUser = { uid: "account-a" }
    unbind = bindPublishedPrincipal(() => published)
  })

  afterEach(() => {
    for (const release of releases.splice(0)) release()
    unbind()
  })

  it("does not hold the brief lag of an ordinary account switch", async () => {
    auth.currentUser = { uid: "account-b" }
    expect(principalTransitionPending()).toBe(false)
    await expect(admitPrincipal("account-b")).resolves.toBeUndefined()
  })

  it("does not hold a sign-in when no account is published", () => {
    published = null
    hold()
    auth.currentUser = { uid: "account-b" }
    expect(principalTransitionPending()).toBe(false)
  })

  it("admits the published account at once while its principal is unchanged", async () => {
    hold()
    expect(principalTransitionPending()).toBe(false)
    await expect(admitPrincipal("account-a")).resolves.toBeUndefined()
  })

  it("waits during a deferred change and refuses work once the account moved", async () => {
    const release = hold()
    auth.currentUser = { uid: "account-b" }
    let outcome = "pending"
    const work = admitPrincipal("account-b").then(
      () => (outcome = "admitted"),
      (error: Error) => (outcome = error.name)
    )
    await Promise.resolve()
    notifyPrincipalChanged()
    await Promise.resolve()
    expect(outcome).toBe("pending")

    published = "account-b"
    release()
    await work
    expect(outcome).toBe("AbortError")
  })

  it("refuses the old account's held work as an abort after it signs out elsewhere", async () => {
    const release = hold()
    auth.currentUser = null
    const work = admitPrincipal("account-a").catch((error: unknown) => error)
    await Promise.resolve()
    published = null
    release()
    const error = await work
    expect(error).toBeInstanceOf(DOMException)
    expect((error as DOMException).name).toBe("AbortError")
  })

  it("refuses work while a deferred change that never published leaves the screen and Firebase apart", async () => {
    // The transition failed or was superseded: its hold is released while the
    // screen still shows account A and Firebase holds B.
    hold()
    auth.currentUser = { uid: "account-b" }
    const waiting = admitPrincipal("account-b").catch(
      (error: Error) => error.name
    )
    await Promise.resolve()
    releases.pop()!()
    expect(principalTransitionPending()).toBe(true)
    expect(await waiting).toBe("AbortError")
    // Nothing is left to settle, so later work is refused rather than parked.
    await expect(admitPrincipal("account-b")).rejects.toMatchObject({
      name: "AbortError",
    })

    // Firebase returns to the displayed account: the mismatch is resolved.
    auth.currentUser = { uid: "account-a" }
    notifyPrincipalChanged()
    expect(principalTransitionPending()).toBe(false)
    await expect(admitPrincipal("account-a")).resolves.toBeUndefined()
  })

  it("rejects with the caller's abort reason", async () => {
    hold()
    auth.currentUser = { uid: "account-b" }
    const controller = new AbortController()
    const work = admitPrincipal("account-a", controller.signal)
    const reason = new Error("caller gave up")
    controller.abort(reason)
    await expect(work).rejects.toBe(reason)
  })
})
