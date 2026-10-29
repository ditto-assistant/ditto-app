/// <reference lib="dom" />
import { webcrypto } from "node:crypto"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import type { RemoteSessionScope } from "@/hooks/useRemoteSession"
import {
  draftStorageKey,
  pruneDraftsOutsideAccount,
  readLocalDraft,
  writeLocalDraft,
} from "./composerDrafts"
import {
  prepareRemoteSubmissionIntent,
  releaseRemoteSubmissionIntent,
  remoteSubmissionIntents,
  remoteSubmissionPayload,
} from "./remoteSubmissionIntent"

const api = "https://be-4036-api.heyditto.ai"
const scope = (): RemoteSessionScope => ({
  user: { uid: "owner" } as User,
  accountVersion: 1,
  graphKgId: "graph",
  threadId: "visible-thread",
  controlId: "launch-alias",
  generation: 1,
})
const payload = () =>
  remoteSubmissionPayload("exact text", [
    { name: "image.png", size: 10, type: "image/png", sha256: "file-digest" },
  ])
const revisions = { inputRevision: 3, fileRevision: 2 }
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
beforeEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  const locks = new Map<string, Promise<unknown>>()
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (name: string, _options: unknown, run: () => unknown) => {
        const result = (locks.get(name) ?? Promise.resolve()).then(run)
        locks.set(
          name,
          result.catch(() => undefined)
        )
        return result
      },
    },
  })
  Object.defineProperty(crypto, "subtle", {
    configurable: true,
    value: webcrypto.subtle,
  })
})
function faultStorage(
  overrides: Partial<
    Pick<Storage, "key" | "getItem" | "setItem" | "removeItem">
  >
) {
  const backing = localStorage
  vi.stubGlobal("localStorage", {
    get length() {
      return backing.length
    },
    key: overrides.key ?? backing.key.bind(backing),
    getItem: overrides.getItem ?? backing.getItem.bind(backing),
    setItem: overrides.setItem ?? backing.setItem.bind(backing),
    removeItem: overrides.removeItem ?? backing.removeItem.bind(backing),
  })
  return backing
}

async function prepare(s = scope(), origin = api, p = payload()) {
  const result = await prepareRemoteSubmissionIntent(
    s,
    origin,
    p,
    revisions,
    () => true
  )
  expect(result.kind).toBe("ready")
  if (result.kind !== "ready") throw new Error("intent did not persist")
  return result.intent
}

it("persists before returning, blocks the exact payload and excludes transport URLs/blob IDs", async () => {
  const refs = [
    {
      name: "image.png",
      size: 10,
      type: "image/png",
      sha256: "file-digest",
      contentId: "PRIVATE_BLOB_ID",
      downloadUrl: "PRIVATE_DOWNLOAD_URL",
    },
  ]
  const value = remoteSubmissionPayload("inspect", refs)
  const intent = await prepare(scope(), api, value)
  expect(readLocalDraft(intent.scope)?.prompt).toBe(value)
  expect(
    await prepareRemoteSubmissionIntent(
      scope(),
      api,
      value,
      revisions,
      () => true
    )
  ).toEqual({ kind: "blocked" })
  const stored = localStorage.getItem(draftStorageKey(intent.scope))!
  expect(stored).toContain("inputRevision")
  expect(stored).not.toContain("PRIVATE_BLOB_ID")
  expect(stored).not.toContain("PRIVATE_DOWNLOAD_URL")
})

it.each(["uid", "graph", "thread", "control", "api"])(
  "does not adopt another %s binding",
  async (kind) => {
    await prepare()
    const other: RemoteSessionScope = {
      ...scope(),
      ...(kind === "uid" ? { user: { uid: "other" } as User } : {}),
      ...(kind === "graph" ? { graphKgId: "another-graph" } : {}),
      ...(kind === "thread" ? { threadId: "another-thread" } : {}),
      ...(kind === "control" ? { controlId: "another-control" } : {}),
    }
    const origin = kind === "api" ? "https://other-api.heyditto.ai" : api
    expect(remoteSubmissionIntents(other, origin)).toEqual([])
  }
)

it("serializes concurrent preparations of one owned payload", async () => {
  const results = await Promise.all([
    prepareRemoteSubmissionIntent(
      scope(),
      api,
      payload(),
      revisions,
      () => true
    ),
    prepareRemoteSubmissionIntent(
      scope(),
      api,
      payload(),
      revisions,
      () => true
    ),
  ])
  expect(results.map((r) => r.kind).sort()).toEqual(["blocked", "ready"])
  expect(remoteSubmissionIntents(scope(), api)).toHaveLength(1)
})

it("does not let an old receipt delete a newer same-payload attempt", async () => {
  const first = await prepare()
  expect(await releaseRemoteSubmissionIntent(first, () => true)).toBe(true)
  const newer = await prepare()
  expect(newer.attemptId).not.toBe(first.attemptId)
  expect(await releaseRemoteSubmissionIntent(first, () => true)).toBe(false)
  expect(remoteSubmissionIntents(scope(), api)[0].attemptId).toBe(
    newer.attemptId
  )
})

it("rejects a held preparation after its draft/scope generation changes", async () => {
  let held!: () => unknown
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (_name: string, _options: unknown, run: () => unknown) =>
        new Promise((resolve) => {
          held = () => resolve(run())
        }),
    },
  })
  let current = true
  const pending = prepareRemoteSubmissionIntent(
    scope(),
    api,
    payload(),
    revisions,
    () => current
  )
  await vi.waitFor(() => expect(held).toBeTypeOf("function"))
  current = false
  held()
  expect(await pending).toEqual({ kind: "stale" })
  expect(remoteSubmissionIntents(scope(), api)).toEqual([])
})

it("retains a marker when retry acknowledgement loses scope ownership or removal fails", async () => {
  const intent = await prepare()
  expect(await releaseRemoteSubmissionIntent(intent, () => false)).toBe(false)
  const denied = vi.spyOn(localStorage, "removeItem").mockImplementation(() => {
    throw new DOMException("SecurityError")
  })
  expect(await releaseRemoteSubmissionIntent(intent, () => true)).toBe(false)
  expect(remoteSubmissionIntents(scope(), api)).toHaveLength(1)
  denied.mockRestore()
  expect(await releaseRemoteSubmissionIntent(intent, () => true)).toBe(true)
})

it("refuses preparation on quota failure without evicting the current draft", async () => {
  const current = {
    uid: "owner",
    accountVersion: 1,
    kgID: "graph",
    agentID: "remote-control:visible-thread",
    localOnly: true,
  }
  writeLocalDraft(current, { prompt: "keep current", updatedAt: 1 })
  const remove = vi.fn()
  const backing = faultStorage({
    removeItem: remove,
    setItem: () => {
      throw new DOMException("QuotaExceededError")
    },
  })
  expect(
    await prepareRemoteSubmissionIntent(
      scope(),
      api,
      payload(),
      revisions,
      () => true
    )
  ).toEqual({ kind: "unavailable" })
  expect(remove).not.toHaveBeenCalled()
  expect(backing.getItem(draftStorageKey(current))).toContain("keep current")
})

it("preserves an old unresolved marker through ordinary quota eviction without age-based cleanup", async () => {
  const intent = await prepare()
  const record = readLocalDraft(intent.scope)!
  writeLocalDraft(
    intent.scope,
    { ...record, updatedAt: Date.now() - 90 * 24 * 60 * 60 * 1000 },
    { evictOnQuota: false }
  )
  const ordinary = {
    uid: "owner",
    accountVersion: 1,
    kgID: "graph",
    agentID: "old-ordinary",
    localOnly: true,
  }
  writeLocalDraft(ordinary, { prompt: "ordinary", updatedAt: Date.now() })
  const original = localStorage.getItem(draftStorageKey(intent.scope))
  const backing = localStorage
  let first = true
  vi.stubGlobal("localStorage", {
    get length() {
      return backing.length
    },
    key: (index: number) => backing.key(index),
    getItem: (key: string) => backing.getItem(key),
    removeItem: (key: string) => backing.removeItem(key),
    setItem: (key: string, value: string) => {
      if (first) {
        first = false
        throw new DOMException("QuotaExceededError")
      }
      backing.setItem(key, value)
    },
  })
  expect(
    writeLocalDraft(
      { ...ordinary, agentID: "new-ordinary" },
      { prompt: "latest", updatedAt: 3 }
    )
  ).toBe(true)
  expect(backing.getItem(draftStorageKey(intent.scope))).toBe(original)
  expect(remoteSubmissionIntents(scope(), api)).toHaveLength(1)
})

it("keeps a malformed recognized marker uncertain until explicit removal", async () => {
  const intent = await prepare()
  localStorage.setItem(draftStorageKey(intent.scope), "not valid JSON")
  const [unknown] = remoteSubmissionIntents(scope(), api)
  expect(unknown.payload).toBeNull()
  expect(
    await prepareRemoteSubmissionIntent(
      scope(),
      api,
      "different payload",
      revisions,
      () => true
    )
  ).toEqual({ kind: "blocked" })
  expect(await releaseRemoteSubmissionIntent(unknown, () => true)).toBe(true)
  expect(remoteSubmissionIntents(scope(), api)).toEqual([])
})

it("refuses a write that does not read back as durable", async () => {
  faultStorage({ setItem: () => undefined })
  expect(
    await prepareRemoteSubmissionIntent(
      scope(),
      api,
      payload(),
      revisions,
      () => true
    )
  ).toEqual({ kind: "unavailable" })
})

it("refuses preparation when exclusive storage coordination is unavailable", async () => {
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: undefined,
  })
  expect(
    await prepareRemoteSubmissionIntent(
      scope(),
      api,
      payload(),
      revisions,
      () => true
    )
  ).toEqual({ kind: "unavailable" })
  expect(remoteSubmissionIntents(scope(), api)).toEqual([])
})

it("does not treat an unreadable intent inventory as empty", async () => {
  await prepare()
  faultStorage({
    key: () => {
      throw new DOMException("SecurityError")
    },
  })
  expect(() => remoteSubmissionIntents(scope(), api)).toThrow(
    "Draft storage unavailable"
  )
  expect(
    await prepareRemoteSubmissionIntent(
      scope(),
      api,
      payload(),
      revisions,
      () => true
    )
  ).toEqual({ kind: "unavailable" })
})

it("reopens the same UID's durable fence after page counter reset, while still pruning other UIDs", async () => {
  const original = { ...scope(), accountVersion: 7 }
  const intent = await prepare(original)
  const ordinary = {
    uid: "owner",
    accountVersion: 7,
    kgID: "graph",
    agentID: "normal-draft",
    localOnly: true,
  }
  writeLocalDraft(ordinary, {
    prompt: "ordinary previous generation",
    updatedAt: 1,
  })
  expect(pruneDraftsOutsideAccount({ uid: "owner", accountVersion: 8 })).toBe(1)
  const freshPage = { ...scope(), accountVersion: 0, generation: 99 }
  expect(remoteSubmissionIntents(freshPage, api)).toHaveLength(1)
  expect(
    await prepareRemoteSubmissionIntent(
      freshPage,
      api,
      payload(),
      revisions,
      () => true
    )
  ).toEqual({ kind: "blocked" })
  expect(await releaseRemoteSubmissionIntent(intent, () => false)).toBe(false)
  expect(
    pruneDraftsOutsideAccount({ uid: "another-user", accountVersion: 0 })
  ).toBe(1)
  expect(remoteSubmissionIntents(freshPage, api)).toEqual([])
})

it("uses the same exclusive lock for one durable payload across page account generations", async () => {
  const lock = vi.spyOn(navigator.locks, "request")
  await prepare({ ...scope(), accountVersion: 7 })
  expect(
    await prepareRemoteSubmissionIntent(
      { ...scope(), accountVersion: 0 },
      api,
      payload(),
      revisions,
      () => true
    )
  ).toEqual({ kind: "blocked" })
  expect(lock).toHaveBeenCalledTimes(2)
  expect(lock.mock.calls[0][0]).toBe(lock.mock.calls[1][0])
})

it("retires only its newly written candidate after failed readback, before any send can start", async () => {
  const backing = localStorage
  faultStorage({
    setItem: (key: string, _value: string) =>
      backing.setItem(key, "invalid record"),
  })
  expect(
    await prepareRemoteSubmissionIntent(
      scope(),
      api,
      payload(),
      revisions,
      () => true
    )
  ).toEqual({ kind: "unavailable" })
  expect(remoteSubmissionIntents(scope(), api)).toEqual([])
  expect(backing.length).toBe(0)
})
