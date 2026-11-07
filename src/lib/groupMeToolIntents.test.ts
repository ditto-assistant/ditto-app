import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { IDBFactory } from "fake-indexeddb"
import {
  beginGroupMeToolIntent,
  confirmGroupMeToolIntent,
} from "./groupMeToolIntents"
const scope = {
  uid: "owner",
  accountVersion: 1,
  agentID: "__groupme-tools__:chat:create:polls",
  kgID: null,
  localOnly: true,
}
beforeEach(() => vi.stubGlobal("indexedDB", new IDBFactory()))
afterEach(() => vi.unstubAllGlobals())
it("admits one opaque identity atomically across concurrent tabs and account versions", async () => {
  const candidates = await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      beginGroupMeToolIntent(
        { ...scope, accountVersion: index + 1 },
        "private poll text"
      )
    )
  )
  expect(new Set(candidates.map((x) => x.actionId)).size).toBe(1)
  expect(candidates[0].key).not.toContain("private poll text")
  expect(
    await beginGroupMeToolIntent(
      { ...scope, uid: "another-owner" },
      "private poll text"
    )
  ).not.toEqual(candidates[0])
  expect(await beginGroupMeToolIntent(scope, "changed poll text")).not.toEqual(
    candidates[0]
  )
  expect(await beginGroupMeToolIntent(scope, "private poll text")).toEqual(
    candidates[0]
  )
})
it("recovers a still-marked confirmed retry and rotates only for a fresh explicit intent", async () => {
  const first = await beginGroupMeToolIntent(scope, "payload")
  expect(await confirmGroupMeToolIntent(first)).toBe(true)
  expect(
    await beginGroupMeToolIntent(scope, "payload", first.actionId)
  ).toEqual(first)
  const next = await beginGroupMeToolIntent(scope, "payload")
  expect(next.actionId).not.toBe(first.actionId)
  expect(await confirmGroupMeToolIntent(first)).toBe(false)
  expect(await beginGroupMeToolIntent(scope, "payload")).toEqual(next)
})
it("preserves a valid legacy unresolved draft identity during first admission", async () => {
  const legacy = crypto.randomUUID()
  expect(
    (await beginGroupMeToolIntent(scope, "payload", legacy)).actionId
  ).toBe(legacy)
})
it("does not admit an operation when durable storage is unavailable", async () => {
  vi.stubGlobal("indexedDB", undefined)
  await expect(beginGroupMeToolIntent(scope, "payload")).rejects.toThrow()
})
