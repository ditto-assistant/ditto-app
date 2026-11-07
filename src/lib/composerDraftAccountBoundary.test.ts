import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const auth = vi.hoisted(() => ({
  ready: vi.fn(),
  unscoped: vi.fn(),
  forUser: vi.fn(),
}))

vi.mock("@/lib/fetch", () => ({
  waitForAuthReady: () => auth.ready(),
  fetchWithDittoHeaders: (...args: unknown[]) => auth.unscoped(...args),
  fetchWithDittoHeadersForUser: (...args: unknown[]) => auth.forUser(...args),
}))

import {
  cancelDraftWrites,
  clearAllLocalDrafts,
  discardDraft,
  flushDraftWrites,
  readLocalDraft,
  saveDraft,
  setDraftWriteGuard,
  type DraftScope,
} from "./composerDrafts"

const scope: DraftScope = {
  accountVersion: 1,
  uid: "account-a",
  agentID: "main",
  kgID: "",
}

describe("draft account boundary", () => {
  beforeEach(() => {
    clearAllLocalDrafts()
    cancelDraftWrites()
    vi.clearAllMocks()
    vi.spyOn(console, "error").mockImplementation(() => {})
    // Model the reactive UI still believing account A is active after the
    // underlying Firebase principal has already changed to B.
    setDraftWriteGuard(() => true)
    auth.ready.mockResolvedValue({ uid: "account-b" })
    auth.unscoped.mockResolvedValue(new Response(null, { status: 204 }))
    auth.forUser.mockResolvedValue(new Response(null, { status: 204 }))
  })

  afterEach(() => {
    cancelDraftWrites()
    setDraftWriteGuard(null)
    vi.restoreAllMocks()
  })

  it("does not PATCH account A's draft using account B's principal", async () => {
    saveDraft(scope, { prompt: "private to A", updatedAt: 1 })
    await flushDraftWrites()

    expect(auth.ready).toHaveBeenCalled()
    expect(auth.unscoped).not.toHaveBeenCalled()
    expect(auth.forUser).not.toHaveBeenCalled()
    expect(readLocalDraft(scope)).toMatchObject({
      prompt: "private to A",
      dirty: true,
    })
  })

  it("does not DELETE account B's draft when discarding account A's", async () => {
    discardDraft(scope)
    await vi.waitFor(() => expect(auth.ready).toHaveBeenCalled())

    expect(auth.unscoped).not.toHaveBeenCalled()
    expect(auth.forUser).not.toHaveBeenCalled()
    expect(readLocalDraft(scope)).toMatchObject({ prompt: "", dirty: true })
  })

  it("does not DELETE account B's draft for an empty queued draft", async () => {
    saveDraft(scope, { prompt: "", updatedAt: Date.now() })
    await flushDraftWrites()

    expect(auth.ready).toHaveBeenCalled()
    expect(auth.unscoped).not.toHaveBeenCalled()
    expect(auth.forUser).not.toHaveBeenCalled()
    expect(readLocalDraft(scope)).toMatchObject({ prompt: "", dirty: true })
  })

  it("keeps a dirty local draft when the account has signed out", async () => {
    auth.ready.mockResolvedValue(null)
    saveDraft(scope, { prompt: "private to A", updatedAt: 1 })
    await flushDraftWrites()

    expect(auth.unscoped).not.toHaveBeenCalled()
    expect(auth.forUser).not.toHaveBeenCalled()
    expect(readLocalDraft(scope)).toMatchObject({
      prompt: "private to A",
      dirty: true,
    })
  })

  it("still dispatches a write when the captured owner matches", async () => {
    const account = { uid: "account-a" }
    auth.ready.mockResolvedValue(account)
    auth.forUser.mockResolvedValue(
      new Response(JSON.stringify({ prompt: "private to A" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    )
    saveDraft(scope, { prompt: "private to A", updatedAt: 1 })
    await flushDraftWrites()

    expect(auth.unscoped).not.toHaveBeenCalled()
    expect(auth.forUser).toHaveBeenCalledWith(
      account,
      expect.stringContaining("/api/v5/agents/main/draft"),
      expect.objectContaining({ method: "PATCH" })
    )
  })
})
