import { afterEach, expect, it } from "vitest"
import {
  type DraftRecord,
  type DraftScope,
  pruneDraftsOutsideAccount,
  writeLocalDraft,
} from "./composerDrafts"
import {
  clearTransitionInputs,
  forgetAccountDrafts,
  rememberTransitionInput,
  retainedDirtyDrafts,
  retainPendingSessionDraft,
  takeTransitionInput,
  type TransitionInputScope,
} from "./draftSessionRetention"

afterEach(() => {
  clearTransitionInputs()
  retainedDirtyDrafts.clear()
})

it("warns before unloading while the only copy of an account draft is in memory", () => {
  const unloading = () => {
    const event = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  const scope: TransitionInputScope = {
    uid: "account-b",
    graphAlias: "work",
    graphReady: true,
    kgID: "kg-work",
    agentID: "thread",
    surface: "chat",
  }
  expect(unloading()).toBe(false)
  rememberTransitionInput(scope, "new typing")
  expect(unloading()).toBe(true)
  retainedDirtyDrafts.set("old-account-draft", {
    prompt: "unsynced text",
    updatedAt: 1,
    dirty: true,
  })
  clearTransitionInputs()
  expect(unloading()).toBe(true)
  retainedDirtyDrafts.clear()
  expect(unloading()).toBe(false)
  const release = retainPendingSessionDraft()
  expect(unloading()).toBe(true)
  release()
  release()
  expect(unloading()).toBe(false)
})

it("does not warn over another account's cleared draft (DITTO-3665)", () => {
  const unloading = () => {
    const event = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  const scope = (uid: string): DraftScope => ({
    accountVersion: 1,
    uid,
    agentID: "main",
    kgID: "",
  })
  const switchTo = (uid: string) =>
    pruneDraftsOutsideAccount({ accountVersion: 1, uid })

  // Sending a message empties its draft, unsynced until the server confirms.
  switchTo("account-a")
  writeLocalDraft(scope("account-a"), {
    prompt: "",
    updatedAt: Date.now(),
    dirty: true,
    meta: { composerMode: "thread", attachments: [] },
  })
  switchTo("account-b")
  expect(retainedDirtyDrafts.size).toBe(1)
  expect(unloading()).toBe(false)

  // Unsent text, or a send whose outcome is unknown, still warns.
  switchTo("account-a")
  writeLocalDraft(scope("account-a"), {
    prompt: "unsent",
    updatedAt: Date.now(),
    dirty: true,
  })
  switchTo("account-b")
  expect(unloading()).toBe(true)

  retainedDirtyDrafts.clear()
  retainedDirtyDrafts.set("uncertain-send", {
    prompt: "",
    updatedAt: 1,
    dirty: true,
    meta: {
      connectorSend: { operationId: "op" },
    } as unknown as DraftRecord["meta"],
  })
  expect(unloading()).toBe(true)
  localStorage.clear()
})

it("forgets a pending session draft only when its owner is removed", () => {
  let forgotten = 0
  const release = retainPendingSessionDraft("account-a", () => forgotten++)
  forgetAccountDrafts("account-b")
  expect(forgotten).toBe(0)
  forgetAccountDrafts("account-a")
  expect(forgotten).toBe(1)
  release()
  expect(forgotten).toBe(1)
})

it("retains pending input through resolution of the same workspace without sharing it with other scopes", () => {
  const loading: TransitionInputScope = {
    uid: "account-b",
    graphAlias: "work",
    graphReady: false,
    kgID: "",
    agentID: "thread",
    surface: "chat",
  }
  rememberTransitionInput(loading, "typed while loading")
  expect(
    takeTransitionInput({
      ...loading,
      uid: "account-c",
      graphReady: true,
      kgID: "kg-work",
    })
  ).toBeUndefined()
  expect(
    takeTransitionInput({
      ...loading,
      graphAlias: "other",
      graphReady: true,
      kgID: "kg-work",
    })
  ).toBeUndefined()
  expect(
    takeTransitionInput({
      ...loading,
      agentID: "other-thread",
      graphReady: true,
      kgID: "kg-work",
    })
  ).toBeUndefined()
  expect(
    takeTransitionInput({ ...loading, graphReady: true, kgID: "kg-work" })
  ).toBe("typed while loading")
  expect(
    takeTransitionInput({ ...loading, graphReady: true, kgID: "kg-work" })
  ).toBeUndefined()
})

it("does not resurrect older unresolved input after the resolved workspace received newer input", () => {
  const loading: TransitionInputScope = {
    uid: "account-b",
    graphAlias: "work",
    graphReady: false,
    kgID: "",
    agentID: "thread",
    surface: "chat",
  }
  const resolved = { ...loading, graphReady: true, kgID: "kg-work" }
  rememberTransitionInput(loading, "old text")
  rememberTransitionInput(resolved, "new text")
  expect(takeTransitionInput(resolved)).toBe("new text")
  expect(takeTransitionInput(resolved)).toBeUndefined()
})
