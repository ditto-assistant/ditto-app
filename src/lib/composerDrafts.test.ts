/// <reference lib="dom" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const api = vi.hoisted(() => ({
  save: vi.fn(
    async (..._args: unknown[]) => ({ ok: {} }) as { ok?: unknown; err?: Error }
  ),
  remove: vi.fn(
    async (..._args: unknown[]) => ({ ok: {} }) as { ok?: unknown; err?: Error }
  ),
}))

vi.mock("@/api/userDrafts", () => ({
  saveAgentDraft: (
    agentID: string,
    kgID: string | null,
    prompt: string,
    metadata?: unknown
  ) => api.save(agentID, kgID, prompt, metadata),
  deleteAgentDraft: (agentID: string, kgID: string | null) =>
    api.remove(agentID, kgID),
}))

import {
  cancelDraftWrites,
  clearAllLocalDrafts,
  clearLocalDraft,
  discardDraft,
  DRAFT_TOMBSTONE_TTL_MS,
  type DraftScope,
  draftStorageKey,
  flushDraftWrites,
  hasPendingDraftWrites,
  localDraftAgentIDs,
  pruneDraftsOutsideAccount,
  readLocalDraft,
  reconcileConfirmedConnectorDraft,
  rememberConfirmedConnectorIntent,
  REMOTE_TURN_RECOVERY_DRAFT_PREFIX,
  resolveDraftHydration,
  saveDraft,
  setDraftWriteGuard,
  writeLocalDraft,
} from "./composerDrafts"
import {
  forgetAccountDrafts,
  setActiveDraftOwner,
} from "./draftSessionRetention"

const scope = (overrides: Partial<DraftScope> = {}): DraftScope => ({
  accountVersion: 0,
  uid: "user-a",
  agentID: "main",
  kgID: "",
  ...overrides,
})

beforeEach(() => {
  clearAllLocalDrafts()
  localStorage.clear()
  api.save.mockClear()
  api.remove.mockClear()
  cancelDraftWrites()
  setDraftWriteGuard(null)
})

it("lists only valid current-account graph mirror identities", () => {
  for (const value of [
    scope(),
    scope({ uid: "other" }),
    scope({ accountVersion: 1 }),
    scope({ kgID: "other" }),
  ])
    writeLocalDraft(value, { prompt: "private", updatedAt: 1 })
  localStorage.setItem("ditto:composer-draft:v1:{malformed", "private")
  localStorage.setItem("unrelated", "private")
  expect(localDraftAgentIDs(scope())).toEqual(["main"])
})

it("refuses a recovery copy without evicting another unsent draft on quota failure", () => {
  const active = scope()
  writeLocalDraft(active, { prompt: "newer unsent input", updatedAt: 1 })
  const blocked = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new DOMException("quota", "QuotaExceededError")
  })
  try {
    expect(
      writeLocalDraft(
        scope({ agentID: "recovery" }),
        { prompt: "previously submitted message", updatedAt: 2 },
        { evictOnQuota: false }
      )
    ).toBe(false)
    expect(readLocalDraft(active)?.prompt).toBe("newer unsent input")
  } finally {
    blocked.mockRestore()
  }
})

it.each([false, true])(
  "queues a refused mirror only when local durability is not required: required=%s",
  async (required) => {
    const denied = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError")
    })
    try {
      expect(
        saveDraft(
          scope(),
          {
            prompt: "Preserve original",
            updatedAt: Date.now(),
            meta: { composerMode: "thread" },
          },
          { requireLocalMirror: required }
        )
      ).toBe(false)
      await flushDraftWrites()
      expect(api.save).toHaveBeenCalledTimes(required ? 0 : 1)
    } finally {
      denied.mockRestore()
    }
  }
)

describe("confirmed connector receipts", () => {
  it("keeps a refreshed old-position receipt when storage is denied and expired entries fill the cache", () => {
    const clock = vi.spyOn(Date, "now")
    const denied = vi.fn(() => {
      throw new Error("Synthetic storage denial")
    })
    vi.stubGlobal("localStorage", { getItem: denied, setItem: denied })
    const started = 1_800_000_000_000
    try {
      clock.mockReturnValue(started)
      rememberConfirmedConnectorIntent(scope(), "refreshed-front")
      for (let index = 0; index < 1023; index++)
        rememberConfirmedConnectorIntent(scope(), `expired-${index}`)
      clock.mockReturnValue(started + DRAFT_TOMBSTONE_TTL_MS / 2)
      rememberConfirmedConnectorIntent(scope(), "refreshed-front")
      clock.mockReturnValue(started + DRAFT_TOMBSTONE_TTL_MS + 1)
      rememberConfirmedConnectorIntent(scope(), "new-after-expiry")
      const result = reconcileConfirmedConnectorDraft(scope(), {
        prompt: "Already delivered",
        updatedAt: 1,
        meta: {
          connectorSend: {
            actionId: "refreshed-front",
            payload: "opaque-legacy",
          },
        },
      })
      expect(denied).toHaveBeenCalled()
      expect(result.prompt).toBe("")
      expect(result.meta?.connectorSend).toBeUndefined()
    } finally {
      vi.unstubAllGlobals()
      clock.mockRestore()
    }
  })

  it("sweeps expired unused receipts with bounded work that advances across reloads", async () => {
    const now = Date.now()
    for (let i = 0; i < 140; i++) localStorage.setItem(`unrelated-${i}`, "keep")
    for (let i = 0; i < 130; i++)
      localStorage.setItem(
        `ditto:composer-confirmed:v1:unused-${i}`,
        String(now - DRAFT_TOMBSTONE_TTL_MS - 1)
      )
    localStorage.setItem("ditto:composer-confirmed:v1:invalid", "Infinity")
    localStorage.setItem("ditto:composer-confirmed:v1:recent", String(now))
    const inspected = vi.spyOn(Storage.prototype, "key")
    try {
      for (let run = 0; run < 8; run++) {
        vi.resetModules()
        const reloaded = await import("./composerDrafts")
        inspected.mockClear()
        reloaded.rememberConfirmedConnectorIntent(scope(), `new-${run}`)
        expect(inspected.mock.calls.length).toBeLessThanOrEqual(64)
      }
    } finally {
      inspected.mockRestore()
    }
    for (let i = 0; i < 130; i++)
      expect(
        localStorage.getItem(`ditto:composer-confirmed:v1:unused-${i}`)
      ).toBeNull()
    expect(
      localStorage.getItem("ditto:composer-confirmed:v1:invalid")
    ).toBeNull()
    expect(localStorage.getItem("ditto:composer-confirmed:v1:recent")).toBe(
      String(now)
    )
    expect(localStorage.getItem("unrelated-139")).toBe("keep")
  })
  it("still persists the new receipt when the bounded sweep fails", async () => {
    localStorage.setItem("unrelated", "keep")
    const inspected = vi
      .spyOn(Storage.prototype, "key")
      .mockImplementation(() => {
        throw new Error("Synthetic storage enumeration refusal")
      })
    try {
      rememberConfirmedConnectorIntent(scope(), "after-sweep-refusal")
    } finally {
      inspected.mockRestore()
    }
    vi.resetModules()
    const reloaded = await import("./composerDrafts")
    expect(
      reloaded.reconcileConfirmedConnectorDraft(scope(), {
        prompt: "Delivered",
        updatedAt: 1,
        meta: {
          connectorSend: {
            actionId: "after-sweep-refusal",
            payload: "opaque-legacy",
          },
        },
      }).prompt
    ).toBe("")
  })
  it.each(["Sent text", "Newer text"])(
    "consumes only acknowledged content and preserves newer metadata, text=%s",
    (prompt) => {
      const sent = {
        actionId: "partial-receipt",
        payload: JSON.stringify([
          "Sent text",
          "sent-parent",
          [{ userId: "sent-user", label: "@Sent" }],
          [["same.png", "image/png", 3, "old-sha"]],
        ]),
      }
      rememberConfirmedConnectorIntent(scope(), sent.actionId)
      const result = reconcileConfirmedConnectorDraft(scope(), {
        prompt,
        updatedAt: 1,
        meta: {
          composerMode: "thread" as const,
          connectorSend: sent,
          connectorRetry: sent,
          replyTo: { messageId: "new-parent", preview: "Keep new target" },
          mentions: [
            { userId: "sent-user", label: "@Sent" },
            { userId: "new-user", label: "@New" },
          ],
          attachments: [
            { name: "same.png", type: "image/png", size: 3, sha256: "old-sha" },
            { name: "same.png", type: "image/png", size: 3, sha256: "new-sha" },
          ],
        },
      })
      expect(result.prompt).toBe(prompt === "Sent text" ? "" : "Newer text")
      expect(result.meta).toEqual({
        composerMode: "thread",
        replyTo: { messageId: "new-parent", preview: "Keep new target" },
        mentions: [{ userId: "new-user", label: "@New" }],
        attachments: [
          { name: "same.png", type: "image/png", size: 3, sha256: "new-sha" },
        ],
      })
    }
  )
  it("keeps unverifiable legacy file references and opaque sibling content", () => {
    const sent = {
      actionId: "opaque-siblings",
      payload: "legacy opaque payload",
    }
    rememberConfirmedConnectorIntent(scope(), sent.actionId)
    const meta = {
      connectorSend: sent,
      replyTo: { messageId: "new-target", preview: "Keep" },
      attachments: [{ name: "unknown.png", type: "image/png", size: 3 }],
    }
    const result = reconcileConfirmedConnectorDraft(scope(), {
      prompt: "Newer input",
      updatedAt: 1,
      meta,
    })
    expect(result.prompt).toBe("Newer input")
    expect(result.meta?.replyTo).toEqual(meta.replyTo)
    expect(result.meta?.attachments).toEqual(meta.attachments)
    expect(result.meta?.connectorSend).toBeUndefined()
  })
  it("preserves newer text and context in an independently owned editor", () => {
    const editor = scope({ localOnly: true })
    const sent = {
      actionId: "edit-receipt",
      payload: JSON.stringify(["edited-message", "First edit"]),
    }
    rememberConfirmedConnectorIntent(editor, sent.actionId)
    const result = reconcileConfirmedConnectorDraft(editor, {
      prompt: "Newer edit",
      updatedAt: 1,
      meta: { connectorSend: sent, editingMessageId: "edited-message" },
    })
    expect(result.prompt).toBe("Newer edit")
    expect(result.meta?.editingMessageId).toBe("edited-message")
    expect(result.meta?.connectorSend).toBeUndefined()
  })
  it("reads a receipt after reloading the state module with no in-memory receipt", async () => {
    const record = {
      prompt: "Delivered before reload",
      updatedAt: 1,
      meta: {
        connectorSend: { actionId: "reload-receipt", payload: "payload" },
      },
    }
    rememberConfirmedConnectorIntent(scope(), "reload-receipt")
    vi.resetModules()
    const reloaded = await import("./composerDrafts")
    expect(
      reloaded.reconcileConfirmedConnectorDraft(
        scope({ accountVersion: 5 }),
        record
      ).prompt
    ).toBe("")
  })
  it("qualifies a receipt by account, thread, graph and local-only scope", () => {
    const original = scope()
    const record = {
      prompt: "Delivered once",
      updatedAt: 1,
      meta: {
        connectorSend: { actionId: "unique-receipt", payload: "payload" },
      },
    }
    rememberConfirmedConnectorIntent(original, "unique-receipt")
    expect(
      reconcileConfirmedConnectorDraft(scope({ accountVersion: 9 }), record)
        .prompt
    ).toBe("")
    for (const changed of [
      scope({ uid: "user-b" }),
      scope({ agentID: "other" }),
      scope({ kgID: "other" }),
      scope({ localOnly: true }),
    ])
      expect(reconcileConfirmedConnectorDraft(changed, record)).toBe(record)
  })
  it("expires receipt tombstones without dropping an unrelated new draft", () => {
    vi.useFakeTimers()
    const record = {
      prompt: "Uncertain",
      updatedAt: 1,
      meta: {
        connectorSend: { actionId: "expired-receipt", payload: "payload" },
      },
    }
    rememberConfirmedConnectorIntent(scope(), "expired-receipt")
    vi.advanceTimersByTime(DRAFT_TOMBSTONE_TTL_MS + 1)
    expect(reconcileConfirmedConnectorDraft(scope(), record)).toBe(record)
  })
})

afterEach(() => {
  cancelDraftWrites()
  vi.useRealTimers()
})

describe("resolveDraftHydration precedence", () => {
  it("reports nothing when neither side has a draft", () => {
    expect(resolveDraftHydration(null, undefined)).toEqual({
      prompt: "",
      source: "none",
      updatedAt: 0,
    })
  })

  it("uses the local mirror when the server has not answered", () => {
    const resolved = resolveDraftHydration(
      { prompt: "offline text", updatedAt: 10 },
      undefined
    )
    expect(resolved.prompt).toBe("offline text")
    expect(resolved.source).toBe("local")
  })

  it("keeps a newer local edit when a stale server draft arrives late", () => {
    const resolved = resolveDraftHydration(
      { prompt: "what I just typed", updatedAt: 200 },
      { prompt: "what the server still has", updatedAt: 100 }
    )
    expect(resolved.prompt).toBe("what I just typed")
    expect(resolved.source).toBe("local")
  })

  it("adopts a strictly newer server draft from another device", () => {
    const resolved = resolveDraftHydration(
      { prompt: "typed here earlier", updatedAt: 100 },
      { prompt: "typed on my phone", updatedAt: 300 }
    )
    expect(resolved.prompt).toBe("typed on my phone")
    expect(resolved.source).toBe("server")
  })

  it("does not resurrect a draft the user cleared while offline", () => {
    // The DELETE never left the device, so the server still has the old text.
    // An emptied composer IS an edit and must win on recency.
    const resolved = resolveDraftHydration(
      { prompt: "", updatedAt: 500 },
      { prompt: "text I already deleted", updatedAt: 100 }
    )
    expect(resolved.prompt).toBe("")
  })

  it("never lets a CLEARED server draft beat live local text", () => {
    // A deleted row comes back from GET as ErrNoRows, which the schema parses
    // to updatedAt 0. It must therefore lose to any local edit regardless of
    // clocks — otherwise a draft cleared on one device would wipe what the
    // user is typing on another.
    const resolved = resolveDraftHydration(
      { prompt: "text being typed right now", updatedAt: 5 },
      { prompt: "", updatedAt: 0 }
    )
    expect(resolved.prompt).toBe("text being typed right now")
  })

  it("prefers the local copy on an exact timestamp tie", () => {
    const resolved = resolveDraftHydration(
      { prompt: "local", updatedAt: 42 },
      { prompt: "server", updatedAt: 42 }
    )
    expect(resolved.prompt).toBe("local")
  })

  it("invents no conflict between two identical strings", () => {
    const resolved = resolveDraftHydration(
      { prompt: "same", updatedAt: 1 },
      { prompt: "same", updatedAt: 9 }
    )
    expect(resolved).toMatchObject({ prompt: "same", updatedAt: 9 })
  })

  it.each(["thread", "ditto"] as const)(
    "keeps an unsynced %s destination change over same-text server metadata",
    (destination) => {
      const replyTo = { messageId: "m-1", preview: "the question" }
      saveDraft(scope(), {
        prompt: "same reply",
        updatedAt: 1000,
        meta: { composerMode: destination, replyTo },
      })

      const resolved = resolveDraftHydration(readLocalDraft(scope()), {
        prompt: "same reply",
        updatedAt: 5000,
        meta: {
          composerMode: destination === "thread" ? "ditto" : "thread",
          replyTo,
        },
      })

      expect(resolved).toMatchObject({
        prompt: "same reply",
        source: "local",
        meta: { composerMode: destination, replyTo },
      })
    }
  )

  it("adopts newer same-text server metadata after the local draft has synced", () => {
    const replyTo = { messageId: "m-1", preview: "the question" }
    const resolved = resolveDraftHydration(
      {
        prompt: "same reply",
        updatedAt: 1000,
        dirty: false,
        meta: { composerMode: "thread", replyTo },
      },
      {
        prompt: "same reply",
        updatedAt: 2000,
        meta: { composerMode: "ditto", replyTo },
      }
    )

    expect(resolved).toMatchObject({
      prompt: "same reply",
      source: "server",
      updatedAt: 2000,
      meta: { composerMode: "ditto", replyTo },
    })
  })

  it("loses to any local edit when the server age is unknown", () => {
    const resolved = resolveDraftHydration(
      { prompt: "local", updatedAt: 1 },
      { prompt: "server without a timestamp", updatedAt: 0 }
    )
    expect(resolved.prompt).toBe("local")
  })

  it("carries the reply context and attachment names it restored", () => {
    const resolved = resolveDraftHydration(
      {
        prompt: "about that",
        updatedAt: 5,
        meta: {
          replyTo: { messageId: "m-1", preview: "the question" },
          attachments: [{ name: "shot.png", size: 12, type: "image/png" }],
        },
      },
      undefined
    )
    expect(resolved.meta?.replyTo?.messageId).toBe("m-1")
    expect(resolved.meta?.attachments?.[0]?.name).toBe("shot.png")
  })
})

describe("local mirror", () => {
  it("survives a reload with the exact text", () => {
    writeLocalDraft(scope(), { prompt: "unsent — keep me", updatedAt: 7 })
    expect(readLocalDraft(scope())?.prompt).toBe("unsent — keep me")
  })

  it("keys separate threads separately", () => {
    writeLocalDraft(scope({ agentID: "thread-1" }), {
      prompt: "for thread one",
      updatedAt: 1,
    })
    writeLocalDraft(scope({ agentID: "thread-2" }), {
      prompt: "for thread two",
      updatedAt: 1,
    })
    expect(readLocalDraft(scope({ agentID: "thread-1" }))?.prompt).toBe(
      "for thread one"
    )
    expect(readLocalDraft(scope({ agentID: "thread-2" }))?.prompt).toBe(
      "for thread two"
    )
  })

  it("keys separate accounts separately, so one cannot read the other", () => {
    writeLocalDraft(scope({ uid: "user-a" }), {
      prompt: "A private",
      updatedAt: 1,
    })
    expect(readLocalDraft(scope({ uid: "user-b" }))).toBeNull()
  })

  it("keys separate graphs separately for the same thread", () => {
    writeLocalDraft(scope({ kgID: "" }), { prompt: "personal", updatedAt: 1 })
    writeLocalDraft(scope({ kgID: "app_co_owner" }), {
      prompt: "company",
      updatedAt: 1,
    })
    expect(readLocalDraft(scope({ kgID: "" }))?.prompt).toBe("personal")
    expect(readLocalDraft(scope({ kgID: "app_co_owner" }))?.prompt).toBe(
      "company"
    )
  })

  it("treats an unparseable mirror as no draft rather than throwing", () => {
    localStorage.setItem(draftStorageKey(scope()), "{not json")
    expect(readLocalDraft(scope())).toBeNull()
  })

  it("survives storage that throws on every access", () => {
    // Private windows and hardened settings throw on ACCESS, not just on
    // write. Typing must keep working; the draft is simply not durable.
    vi.stubGlobal("localStorage", {
      get length(): number {
        throw new Error("blocked")
      },
      key: () => {
        throw new Error("blocked")
      },
      getItem: () => {
        throw new Error("blocked")
      },
      setItem: () => {
        throw new Error("blocked")
      },
      removeItem: () => {
        throw new Error("blocked")
      },
      clear: () => {},
    })
    expect(readLocalDraft(scope())).toBeNull()
    expect(writeLocalDraft(scope(), { prompt: "x", updatedAt: 1 })).toBe(false)
    expect(pruneDraftsOutsideAccount({ accountVersion: 0, uid: "u" })).toBe(0)
    vi.unstubAllGlobals()
  })

  it("evicts the oldest drafts rather than losing the one being typed", () => {
    const backing = new Map<string, string>()
    let failNextWrite = true
    const fake = {
      get length(): number {
        return backing.size
      },
      key: (index: number) => [...backing.keys()][index] ?? null,
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (failNextWrite) {
          failNextWrite = false
          throw new DOMException("QuotaExceededError")
        }
        backing.set(key, value)
      },
      removeItem: (key: string) => {
        backing.delete(key)
      },
      clear: () => backing.clear(),
    }
    // Seed two abandoned drafts through the same fake, without tripping the
    // one-shot quota failure.
    vi.stubGlobal("localStorage", fake)
    failNextWrite = false
    writeLocalDraft(scope({ agentID: "ancient" }), {
      prompt: "old",
      updatedAt: 1,
    })
    writeLocalDraft(scope({ agentID: "recent" }), {
      prompt: "newer",
      updatedAt: 2,
    })
    failNextWrite = true

    expect(
      writeLocalDraft(scope({ agentID: "active" }), {
        prompt: "the text being typed right now",
        updatedAt: 99,
      })
    ).toBe(true)
    expect(readLocalDraft(scope({ agentID: "active" }))?.prompt).toBe(
      "the text being typed right now"
    )
    // The oldest abandoned draft made room; the newer one was left alone.
    expect(readLocalDraft(scope({ agentID: "ancient" }))).toBeNull()
    expect(readLocalDraft(scope({ agentID: "recent" }))?.prompt).toBe("newer")
    vi.unstubAllGlobals()
  })

  it("prunes drafts belonging to other accounts", () => {
    writeLocalDraft(scope({ uid: "user-a" }), { prompt: "mine", updatedAt: 1 })
    writeLocalDraft(scope({ uid: "user-b" }), {
      prompt: "someone else's",
      updatedAt: 1,
    })
    writeLocalDraft(scope({ uid: "user-a", accountVersion: 1 }), {
      prompt: "older session",
      updatedAt: 1,
    })
    const removed = pruneDraftsOutsideAccount({
      accountVersion: 0,
      uid: "user-a",
    })
    expect(removed).toBe(2)
    expect(readLocalDraft(scope({ uid: "user-a" }))?.prompt).toBe("mine")
    expect(readLocalDraft(scope({ uid: "user-b" }))).toBeNull()
  })

  it("retains only the owner's unsynced draft in memory while another account is active", () => {
    const owner = scope({ uid: "user-a" })
    const other = scope({ uid: "user-b", accountVersion: 1 })
    const returning = scope({ uid: "user-a", accountVersion: 2 })
    writeLocalDraft(owner, {
      prompt: "offline A draft",
      updatedAt: Date.now(),
      dirty: true,
      meta: { replyTo: { messageId: "reply-a", preview: "private reply" } },
    })
    pruneDraftsOutsideAccount(other)
    expect(localStorage.getItem(draftStorageKey(owner))).toBeNull()
    expect(readLocalDraft(other)).toBeNull()
    pruneDraftsOutsideAccount(returning)
    expect(readLocalDraft(returning)).toMatchObject({
      prompt: "offline A draft",
      dirty: true,
      meta: { replyTo: { messageId: "reply-a" } },
    })
    expect(localStorage.getItem(draftStorageKey(returning))).not.toBeNull()
    forgetAccountDrafts("user-a")
    expect(readLocalDraft(returning)).toBeNull()
    pruneDraftsOutsideAccount(other)
    pruneDraftsOutsideAccount(returning)
    expect(readLocalDraft(returning)).toBeNull()
  })
})

describe("retained local-only edits", () => {
  it("does not bring back an edit whose send was confirmed while away", () => {
    const owner = scope({ uid: "user-a", localOnly: true })
    const other = scope({ uid: "user-b", accountVersion: 1 })
    const returning = scope({ uid: "user-a", accountVersion: 2 })
    writeLocalDraft(owner, {
      prompt: "edited temporary message",
      updatedAt: Date.now(),
      dirty: true,
      meta: {
        editingMessageId: "temporary-message",
        connectorSend: {
          actionId: "temporary-edit",
          payload: JSON.stringify([
            "temporary-message",
            "edited temporary message",
          ]),
        },
      },
    })
    pruneDraftsOutsideAccount(other)
    rememberConfirmedConnectorIntent(owner, "temporary-edit")
    pruneDraftsOutsideAccount(returning)
    expect(readLocalDraft(returning)?.prompt ?? "").toBe("")
    expect(readLocalDraft(returning)?.meta?.connectorSend).toBeUndefined()
  })
})

describe("discarding a retained local-only draft", () => {
  it("does not bring back an unsynced copy kept in memory", () => {
    const owner = scope({ uid: "user-a", localOnly: true })
    const other = scope({ uid: "user-b", accountVersion: 1 })
    const returning = scope({
      uid: "user-a",
      accountVersion: 2,
      localOnly: true,
    })
    writeLocalDraft(owner, {
      prompt: "temporary A draft",
      updatedAt: Date.now(),
      dirty: true,
    })
    pruneDraftsOutsideAccount(other)
    // The owner is active again before its unsynced copy has been written
    // back to storage, so the composer reads the copy kept in memory.
    setActiveDraftOwner(returning)
    expect(localStorage.getItem(draftStorageKey(returning))).toBeNull()
    expect(readLocalDraft(returning)?.prompt).toBe("temporary A draft")
    expect(discardDraft(returning)).toBe(true)
    expect(readLocalDraft(returning)).toBeNull()
    pruneDraftsOutsideAccount(other)
    pruneDraftsOutsideAccount(returning)
    expect(readLocalDraft(returning)).toBeNull()
  })
})

describe("server sync", () => {
  it("mirrors locally on the keystroke and only writes the network after the debounce", async () => {
    vi.useFakeTimers()
    saveDraft(scope(), { prompt: "half a sentence", updatedAt: 1 })
    // Durable immediately — this is the whole point.
    expect(readLocalDraft(scope())?.prompt).toBe("half a sentence")
    expect(api.save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(350)
    expect(api.save).toHaveBeenCalledWith(
      "main",
      "",
      "half a sentence",
      undefined
    )
  })

  it("flushes a keystroke that has not debounced yet when the page goes away", async () => {
    vi.useFakeTimers()
    saveDraft(scope(), { prompt: "typed then reloaded", updatedAt: 1 })
    expect(hasPendingDraftWrites()).toBe(true)
    await flushDraftWrites()
    expect(api.save).toHaveBeenCalledWith(
      "main",
      "",
      "typed then reloaded",
      undefined
    )
    expect(hasPendingDraftWrites()).toBe(false)
    // And the flush must not fire a second write when the timer would have.
    await vi.advanceTimersByTimeAsync(350)
    expect(api.save).toHaveBeenCalledTimes(1)
  })

  it("keeps the local copy when the network write fails", async () => {
    vi.useFakeTimers()
    api.save.mockResolvedValueOnce({ err: new Error("offline") })
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    saveDraft(scope(), { prompt: "written while offline", updatedAt: 1 })
    await vi.advanceTimersByTimeAsync(350)
    expect(readLocalDraft(scope())?.prompt).toBe("written while offline")
    errors.mockRestore()
  })

  it("coalesces to the latest text per thread without crossing threads", async () => {
    vi.useFakeTimers()
    saveDraft(scope({ agentID: "t1" }), { prompt: "one a", updatedAt: 1 })
    saveDraft(scope({ agentID: "t2" }), { prompt: "two a", updatedAt: 1 })
    saveDraft(scope({ agentID: "t1" }), { prompt: "one b", updatedAt: 2 })
    await vi.advanceTimersByTimeAsync(350)
    const written = api.save.mock.calls.map((call) => [call[0], call[2]])
    expect(written).toEqual(
      expect.arrayContaining([
        ["t1", "one b"],
        ["t2", "two a"],
      ])
    )
    expect(written).not.toEqual(expect.arrayContaining([["t2", "one b"]]))
  })

  it("deletes rather than storing an empty draft", async () => {
    vi.useFakeTimers()
    saveDraft(scope(), { prompt: "", updatedAt: 1 })
    await vi.advanceTimersByTimeAsync(350)
    expect(api.remove).toHaveBeenCalledWith("main", "")
    expect(api.save).not.toHaveBeenCalled()
  })

  it("discards everywhere on a confirmed send and cancels the pending write", async () => {
    vi.useFakeTimers()
    saveDraft(scope(), { prompt: "about to be sent", updatedAt: 1 })
    discardDraft(scope())
    expect(readLocalDraft(scope())?.prompt).toBe("")
    await vi.advanceTimersByTimeAsync(350)
    // The queued PATCH must never land after the send cleared the draft.
    expect(api.save).not.toHaveBeenCalled()
    expect(api.remove).toHaveBeenCalledWith("main", "")
  })

  it("applies a send's DELETE after a PATCH that was already in flight", async () => {
    // Observed on a preview: a fragment of a sent follow-up came back as the
    // thread's draft on the next load, in front of the text typed next. The
    // PATCH of the half-typed text was in flight when Enter was pressed, and
    // the server applied it after the send's DELETE.
    vi.useFakeTimers()
    let server: string | null = null
    const inFlight: Array<() => void> = []
    const slowSave = async (...args: unknown[]) => {
      await new Promise<void>((resolve) => inFlight.push(resolve))
      server = args[2] as string
      return { ok: {} }
    }
    const defaultSave = api.save.getMockImplementation()
    const defaultRemove = api.remove.getMockImplementation()
    api.save.mockImplementation(slowSave)
    api.remove.mockImplementation(async () => {
      server = null
      return { ok: {} }
    })
    try {
      saveDraft(scope(), {
        prompt: "Run the shell command `sleep 60` and",
        updatedAt: 1,
      })
      await vi.advanceTimersByTimeAsync(350)
      expect(api.save).toHaveBeenCalledTimes(1)
      // More typing debounces while the first PATCH is still out...
      saveDraft(scope(), {
        prompt: "Run the shell command `sleep 60` and then reply",
        updatedAt: 2,
      })
      await vi.advanceTimersByTimeAsync(350)
      // ...and then the message is sent.
      discardDraft(scope())
      await vi.advanceTimersByTimeAsync(0)
      while (inFlight.length > 0) {
        inFlight.shift()?.()
        await vi.advanceTimersByTimeAsync(0)
      }
      await vi.advanceTimersByTimeAsync(350)
      expect(server).toBeNull()
      // The write queued behind the in-flight one belongs to text that was sent.
      expect(api.save).toHaveBeenCalledTimes(1)
      expect(api.remove).toHaveBeenCalledTimes(1)
    } finally {
      while (inFlight.length > 0) inFlight.shift()?.()
      api.save.mockImplementation(defaultSave!)
      api.remove.mockImplementation(defaultRemove!)
    }
  })

  it("abandons a discard queued behind a write when the account changes", async () => {
    vi.useFakeTimers()
    let currentUID = "user-a"
    setDraftWriteGuard((candidate) => candidate.uid === currentUID)
    let release!: () => void
    const normalSave = api.save.getMockImplementation()
    api.save.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return { ok: {} }
    })
    try {
      saveDraft(scope(), { prompt: "Private draft", updatedAt: 1 })
      await vi.advanceTimersByTimeAsync(350)
      expect(api.save).toHaveBeenCalledTimes(1)
      discardDraft(scope())
      expect(readLocalDraft(scope())?.prompt).toBe("")
      expect(api.remove).not.toHaveBeenCalled()
      currentUID = "user-b"
      cancelDraftWrites()
      release()
      await vi.advanceTimersByTimeAsync(0)
      expect(api.remove).not.toHaveBeenCalled()
    } finally {
      release?.()
      await vi.advanceTimersByTimeAsync(0)
      api.save.mockImplementation(normalSave!)
    }
  })

  it("abandons a debounced write whose account is no longer signed in", async () => {
    vi.useFakeTimers()
    let currentUID = "user-a"
    setDraftWriteGuard((candidate) => candidate.uid === currentUID)
    saveDraft(scope({ uid: "user-a" }), { prompt: "A private", updatedAt: 1 })
    currentUID = "user-b"
    await vi.advanceTimersByTimeAsync(350)
    expect(api.save).not.toHaveBeenCalled()
  })

  it("never touches the network for a local-only composer", async () => {
    vi.useFakeTimers()
    const temporary = scope({ agentID: "__temporary_chat__", localOnly: true })
    saveDraft(temporary, { prompt: "temporary text", updatedAt: 1 })
    await vi.advanceTimersByTimeAsync(350)
    expect(api.save).not.toHaveBeenCalled()
    expect(readLocalDraft(temporary)?.prompt).toBe("temporary text")
    discardDraft(temporary)
    expect(api.remove).not.toHaveBeenCalled()
    expect(readLocalDraft(temporary)).toBeNull()
  })

  it("cannot be resurrected by a stale server copy after an offline discard", () => {
    // The DELETE failed (offline). The tombstone is newer than anything the
    // server still holds, so the composer stays clear on the next load.
    saveDraft(scope(), { prompt: "already sent", updatedAt: 1 })
    discardDraft(scope())
    const resolved = resolveDraftHydration(readLocalDraft(scope()), {
      prompt: "already sent",
      updatedAt: 1,
    })
    expect(resolved.prompt).toBe("")
  })

  it("forgets an expired tombstone so keys do not accumulate forever", () => {
    writeLocalDraft(scope(), {
      prompt: "",
      updatedAt: Date.now() - DRAFT_TOMBSTONE_TTL_MS - 1,
    })
    expect(readLocalDraft(scope())).toBeNull()
    expect(localStorage.getItem(draftStorageKey(scope()))).toBeNull()
  })

  it("never expires a draft that still has text in it", () => {
    writeLocalDraft(scope(), {
      prompt: "written long ago, still unsent",
      updatedAt: Date.now() - 400 * 24 * 60 * 60 * 1000,
    })
    expect(readLocalDraft(scope())?.prompt).toBe(
      "written long ago, still unsent"
    )
  })

  it("clears one mirror without touching the rest", () => {
    writeLocalDraft(scope({ agentID: "a" }), { prompt: "a", updatedAt: 1 })
    writeLocalDraft(scope({ agentID: "b" }), { prompt: "b", updatedAt: 1 })
    clearLocalDraft(scope({ agentID: "a" }))
    expect(readLocalDraft(scope({ agentID: "a" }))).toBeNull()
    expect(readLocalDraft(scope({ agentID: "b" }))?.prompt).toBe("b")
  })
})

/**
 * Hydration conflicts that the timestamp comparison alone gets wrong.
 *
 * Both cases were found in independent review. They are here as unit tests
 * because neither needs a browser: they are decisions about two records.
 */
describe("resolveDraftHydration across two clocks", () => {
  it("keeps a local reply target when the server's newer text has none", () => {
    // Device A saved newer text and never had a reply target; this device has
    // one the user just picked. Taking the newer text must not silently
    // discard the target -- that is the reported symptom, the reply banner
    // vanishing, which is the whole reason an empty-text draft is kept at all.
    const resolved = resolveDraftHydration(
      {
        prompt: "hi",
        updatedAt: 1000,
        meta: { replyTo: { messageId: "500", preview: "" } },
      },
      { prompt: "hello world", updatedAt: 2000 }
    )
    expect(resolved.prompt).toBe("hello world")
    expect(resolved.meta?.replyTo?.messageId).toBe("500")
  })

  it("keeps an unsynced tombstone over a stale server row, whatever the clocks say", () => {
    // discardDraft writes the tombstone and then DELETEs. If the DELETE fails
    // offline the row survives carrying a SERVER timestamp, and comparing it
    // against the tombstone's CLIENT timestamp can put already-sent text back
    // in the composer. An unsynced local edit is the newest thing there is.
    const resolved = resolveDraftHydration(
      { prompt: "", updatedAt: 1000, dirty: true },
      { prompt: "already sent", updatedAt: 2000 }
    )
    expect(resolved.prompt).toBe("")
  })

  it("keeps newer local text when the two clocks disagree", () => {
    // Same class as above, without the tombstone: a client running behind the
    // server loses its newest edit to a row that is older in real time.
    const resolved = resolveDraftHydration(
      { prompt: "typed here just now", updatedAt: 1000, dirty: true },
      { prompt: "written earlier, stamped later", updatedAt: 5000 }
    )
    expect(resolved.prompt).toBe("typed here just now")
  })

  it("still adopts a newer server draft when the local record has no dirty marker", () => {
    // Regression guard, not a failing-old test: records written before the
    // flag existed, and records already synced, must keep behaving exactly as
    // they do today, or a genuinely newer draft from another device is lost.
    const resolved = resolveDraftHydration(
      { prompt: "old", updatedAt: 1000 },
      { prompt: "newer elsewhere", updatedAt: 2000 }
    )
    expect(resolved.prompt).toBe("newer elsewhere")
  })
})

/**
 * The unsynced flag, wired rather than merely consulted.
 *
 * The precedence tests above hand `dirty` to `resolveDraftHydration` directly,
 * so they prove the DECISION and nothing about the plumbing: with those alone,
 * `saveDraft` could stop marking the mirror and `runWrite` could stop adopting
 * the server's clock, and every test would still pass. These cover the halves
 * that make the decision reachable in production.
 */
describe("server sync marks and clears the unsynced flag", () => {
  it("marks a keystroke unsynced in the mirror", () => {
    saveDraft(scope(), { prompt: "typed", updatedAt: 1 })
    expect(readLocalDraft(scope())?.dirty).toBe(true)
  })

  it("adopts the server's timestamp and clears the flag once the write lands", async () => {
    vi.useFakeTimers()
    api.save.mockResolvedValueOnce({ ok: { updatedAt: 9_999 } })
    saveDraft(scope(), { prompt: "typed", updatedAt: 1 })
    // Unsynced first, or the assertion below cannot tell "cleared" from
    // "never set" -- `toBeFalsy()` is true for both.
    expect(readLocalDraft(scope())?.dirty).toBe(true)
    await vi.advanceTimersByTimeAsync(350)
    const mirrored = readLocalDraft(scope())
    // Both sides of any later comparison are now server-stamped.
    expect(mirrored?.updatedAt).toBe(9_999)
    expect(mirrored?.dirty).toBeFalsy()
    expect(mirrored?.prompt).toBe("typed")
  })

  it("leaves the draft unsynced when the write fails", async () => {
    vi.useFakeTimers()
    api.save.mockResolvedValueOnce({ err: new Error("offline") })
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    saveDraft(scope(), { prompt: "written while offline", updatedAt: 1 })
    await vi.advanceTimersByTimeAsync(350)
    expect(readLocalDraft(scope())?.dirty).toBe(true)
    errors.mockRestore()
  })

  it("keeps a tombstone unsynced when the DELETE fails, so text cannot resurrect", async () => {
    vi.useFakeTimers()
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    api.save.mockResolvedValueOnce({ ok: { updatedAt: 5_000 } })
    saveDraft(scope(), { prompt: "sent text", updatedAt: 1 })
    await vi.advanceTimersByTimeAsync(350)
    api.remove.mockResolvedValueOnce({ err: new Error("offline") })
    discardDraft(scope())
    await vi.advanceTimersByTimeAsync(350)
    const mirrored = readLocalDraft(scope())
    expect(mirrored?.prompt).toBe("")
    expect(mirrored?.dirty).toBe(true)
    errors.mockRestore()
  })

  it("does not overwrite a keystroke that landed while the write was in flight", async () => {
    // Regression guard rather than a detector: removing the write-back
    // entirely also passes this. It exists because adopting the server's
    // timestamp unconditionally would clobber text typed mid-request, which is
    // the exact race this file exists to prevent.
    vi.useFakeTimers()
    api.save.mockImplementationOnce(async () => {
      writeLocalDraft(scope(), { prompt: "newer", updatedAt: 5, dirty: true })
      return { ok: { updatedAt: 9_999 } }
    })
    saveDraft(scope(), { prompt: "older", updatedAt: 1 })
    await vi.advanceTimersByTimeAsync(350)
    const mirrored = readLocalDraft(scope())
    expect(mirrored?.prompt).toBe("newer")
    expect(mirrored?.dirty).toBe(true)
  })
})

it.each(["confirmed text", "newer text"])(
  "retires only a consumed editor snapshot while preserving %s",
  (prompt) => {
    const editor = scope({ localOnly: true })
    const sent = {
      actionId: "snapshot-receipt",
      payload: JSON.stringify(["edited-message", "confirmed text"]),
    }
    const editingMessage = {
      id: "row",
      messageId: "edited-message",
      isFromSelf: true as const,
      sentAt: "2026-12-01T12:00:00Z",
      senderId: "self",
      senderName: "Synthetic owner",
      editedAt: "",
    }
    rememberConfirmedConnectorIntent(editor, sent.actionId)
    const result = reconcileConfirmedConnectorDraft(editor, {
      prompt,
      updatedAt: 1,
      meta: {
        connectorSend: sent,
        editingMessageId: "edited-message",
        editingMessage,
      },
    })
    if (prompt === "confirmed text") {
      expect(result.prompt).toBe("")
      expect(result.meta?.editingMessageId).toBeUndefined()
      expect(result.meta?.editingMessage).toBeUndefined()
    } else {
      expect(result.prompt).toBe(prompt)
      expect(result.meta?.editingMessageId).toBe("edited-message")
      expect(result.meta?.editingMessage).toEqual(editingMessage)
    }
  }
)

describe("quota preservation of unresolved connector operations", () => {
  afterEach(() => vi.unstubAllGlobals())
  it.each([
    "connectorSend",
    "connectorRetry",
    "remoteRecoveryTerminal",
  ] as const)(
    "evicts ordinary drafts without losing an older %s record",
    (marker) => {
      const protectedScope = scope({ agentID: "uncertain-operation" })
      const ordinary = scope({ agentID: "ordinary-draft" })
      const active = scope({ agentID: "new-draft" })
      writeLocalDraft(protectedScope, {
        prompt: "Uncertain input",
        updatedAt: 1,
        meta: {
          [marker]: {
            actionId: "original-operation",
            payload: "exact-original-payload",
          },
        },
      })
      writeLocalDraft(ordinary, {
        prompt: "Discardable old input",
        updatedAt: 2,
      })
      const original = localStorage.getItem(draftStorageKey(protectedScope))
      const backing = localStorage
      let quota = true
      vi.stubGlobal("localStorage", {
        get length() {
          return backing.length
        },
        key: (index: number) => backing.key(index),
        getItem: (key: string) => backing.getItem(key),
        setItem: (key: string, value: string) => {
          if (quota) {
            quota = false
            throw new DOMException("QuotaExceededError")
          }
          backing.setItem(key, value)
        },
        removeItem: (key: string) => backing.removeItem(key),
      })
      expect(
        writeLocalDraft(active, { prompt: "New input", updatedAt: 3 })
      ).toBe(true)
      expect(backing.getItem(draftStorageKey(protectedScope))).toBe(original)
      expect(readLocalDraft(ordinary)).toBeNull()
      expect(readLocalDraft(active)?.prompt).toBe("New input")
      vi.unstubAllGlobals()
    }
  )
  it.each([
    "connectorSend",
    "connectorRetry",
    "remoteRecoveryTerminal",
  ] as const)(
    "fails closed when the only quota candidates carry %s, including malformed presence",
    (marker) => {
      const first = scope({ agentID: "valid-uncertain" })
      const malformed = scope({
        uid: "other-owner",
        accountVersion: 2,
        agentID: "malformed-uncertain",
        kgID: "another-graph",
      })
      writeLocalDraft(first, {
        prompt: "Pending input",
        updatedAt: 1,
        meta: {
          [marker]: { actionId: "keep-this-id", payload: "keep-payload" },
        },
      })
      localStorage.setItem(
        draftStorageKey(malformed),
        JSON.stringify({
          prompt: "Opaque legacy input",
          updatedAt: 2,
          meta: { [marker]: null },
        })
      )
      const backing = localStorage
      const original = [draftStorageKey(first), draftStorageKey(malformed)].map(
        (key) => backing.getItem(key)
      )
      const remove = vi.fn((key: string) => backing.removeItem(key))
      vi.stubGlobal("localStorage", {
        get length() {
          return backing.length
        },
        key: (index: number) => backing.key(index),
        getItem: (key: string) => backing.getItem(key),
        setItem: () => {
          throw new DOMException("QuotaExceededError")
        },
        removeItem: remove,
      })
      expect(
        writeLocalDraft(scope({ agentID: "new-active" }), {
          prompt: "New input",
          updatedAt: 3,
        })
      ).toBe(false)
      expect(remove).not.toHaveBeenCalled()
      expect(
        [draftStorageKey(first), draftStorageKey(malformed)].map((key) =>
          backing.getItem(key)
        )
      ).toEqual(original)
      vi.unstubAllGlobals()
    }
  )
})

it.each(["unavailable", "throw", "noop", "success"])(
  "reports verified local-only discard durability: %s",
  (outcome) => {
    const current = scope({ agentID: "local-discard-result", localOnly: true })
    writeLocalDraft(current, {
      prompt: "Keep until removed",
      updatedAt: Date.now(),
    })
    const remove = vi.spyOn(localStorage, "removeItem")
    if (outcome === "throw")
      remove.mockImplementation(() => {
        throw new Error("Synthetic removal denied")
      })
    if (outcome === "noop") remove.mockImplementation(() => {})
    if (outcome === "unavailable") vi.stubGlobal("localStorage", undefined)
    try {
      expect(discardDraft(current)).toBe(outcome === "success")
    } finally {
      vi.unstubAllGlobals()
      remove.mockRestore()
    }
    expect(readLocalDraft(current)?.prompt).toBe(
      outcome === "success" ? undefined : "Keep until removed"
    )
  }
)

it.each([false, true])(
  "preserves an admitted remote backup during ordinary quota eviction (terminal=%s)",
  (terminal) => {
    const backup = scope({
      agentID:
        REMOTE_TURN_RECOVERY_DRAFT_PREFIX +
        JSON.stringify(["https://preview-api", "thread", "control", "turn"]),
      localOnly: true,
    })
    const ordinary = scope({ agentID: "ordinary-old" })
    writeLocalDraft(
      backup,
      {
        prompt: "Only recovery copy",
        updatedAt: 1,
        ...(terminal
          ? { meta: { remoteRecoveryTerminal: true } as never }
          : {}),
      },
      { evictOnQuota: false }
    )
    writeLocalDraft(ordinary, { prompt: "Ordinary old draft", updatedAt: 2 })
    const original = localStorage.getItem(draftStorageKey(backup))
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
    try {
      expect(
        writeLocalDraft(scope({ agentID: "active-new" }), {
          prompt: "New input",
          updatedAt: 3,
        })
      ).toBe(true)
      expect(backing.getItem(draftStorageKey(backup))).toBe(original)
      expect(readLocalDraft(ordinary)).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  }
)
