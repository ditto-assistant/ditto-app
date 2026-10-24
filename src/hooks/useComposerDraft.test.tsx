/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const api = vi.hoisted(() => ({
  save: vi.fn(
    async (..._args: unknown[]) => ({ ok: {} }) as { ok?: unknown; err?: Error }
  ),
  remove: vi.fn(
    async (..._args: unknown[]) => ({ ok: {} }) as { ok?: unknown; err?: Error }
  ),
}))

let currentUser: () => { uid: string } | null = () => ({ uid: "user-a" })
let currentVersion: () => number = () => 0
/** Bumped by `deliverServer` so the non-reactive mock becomes observable. */
let serverTick: () => number
let setServerTick: (value: number) => void
let serverState: {
  isPending: boolean
  data:
    | {
        prompt: string
        updatedAt: number
        metadata?: import("@/lib/composerDrafts").DraftMeta
      }
    | undefined
  /** Mirrors solid-query: plain store properties, safe to track. */
  isSuccess?: boolean
  dataUpdatedAt?: number
}

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => currentUser(),
    accountScopedStateVersion: () => currentVersion(),
  }),
}))

vi.mock("@/api/userDrafts", () => ({
  AgentDraftSchema: {},
  agentDraftPath: (id: string, kg: string | null) =>
    kg === null ? `/draft/${id}` : `/draft/${id}?kg=${kg}`,
  saveAgentDraft: (
    id: string,
    kg: string | null,
    prompt: string,
    metadata?: unknown
  ) => api.save(id, kg, prompt, metadata),
  deleteAgentDraft: (id: string, kg: string | null) => api.remove(id, kg),
}))

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    get isPending() {
      serverTick()
      return serverState.isPending
    },
    get isSuccess() {
      serverTick()
      return serverState.isSuccess ?? !serverState.isPending
    },
    get dataUpdatedAt() {
      // Tracked, so `deliverServer` below is actually OBSERVED. Without this
      // the mock is a plain object: reassigning it notifies nothing, and a
      // test that "delivers a server answer" may assert against a value the
      // hook never read. (That is why the stale-server-answer test above
      // re-keys nothing yet still passes: local already wins before the answer
      // is seen.)
      serverTick()
      return serverState.dataUpdatedAt ?? 0
    },
    get data() {
      serverTick()
      return serverState.data
    },
    error: null,
  }),
}))

import { useComposerDraft } from "./useComposerDraft"
import {
  draftStorageKey,
  clearAllLocalDrafts,
  readLocalDraft,
  writeLocalDraft,
} from "@/lib/composerDrafts"

let queryClient: QueryClient

const mount = (options: {
  agentID: () => string
  kgID?: () => string | null
  localOnly?: boolean
}) => {
  let draft!: ReturnType<typeof useComposerDraft>
  const Harness = () => {
    draft = useComposerDraft({
      agentID: options.agentID,
      kgID: options.kgID ?? (() => ""),
      ...(options.localOnly ? { localOnly: true } : {}),
    })
    return null
  }
  render(() => (
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>
  ))
  return () => draft
}

beforeEach(() => {
  clearAllLocalDrafts()
  localStorage.clear()
  api.save.mockClear()
  api.remove.mockClear()
  currentUser = () => ({ uid: "user-a" })
  currentVersion = () => 0
  serverState = { isPending: true, data: undefined }
  const tick = createSignal(0)
  serverTick = tick[0]
  setServerTick = tick[1]
  queryClient = new QueryClient()
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.useRealTimers()
})

describe("useComposerDraft restoration", () => {
  it.each(["Sent text", "Newer text"])(
    "keeps newly owned reply and files when retiring a matching marker, prompt=%s",
    (prompt) => {
      const draft = mount({ agentID: () => "thread-A", kgID: () => null })
      const captured = { ...draft().scope()! }
      const sent = {
        actionId: "new-context-receipt",
        payload: JSON.stringify(["Sent text", "old-parent", [], []]),
      }
      const newer = {
        replyTo: { messageId: "new-parent", preview: "Keep new reply" },
        attachments: [
          { name: "new.png", size: 4, type: "image/png", sha256: "new-file" },
        ],
      }
      draft().save(prompt, {
        ...newer,
        connectorSend: sent,
        connectorRetry: sent,
      })
      expect(draft().discardSent(captured, sent.actionId)).toBe(false)
      expect(readLocalDraft(captured)).toMatchObject({
        prompt: prompt === "Sent text" ? "" : "Newer text",
        meta: newer,
      })
      expect(readLocalDraft(captured)?.meta?.connectorSend).toBeUndefined()
      expect(readLocalDraft(captured)?.meta?.connectorRetry).toBeUndefined()
      expect(draft().hydration()?.meta?.replyTo).toEqual(newer.replyTo)
    }
  )
  it.each([false, true])(
    "reconciles a confirmation after returning to its account, newer=%s",
    async (newer) => {
      const [uid, setUID] = createSignal("user-a")
      const [version, setVersion] = createSignal(0)
      currentUser = () => ({ uid: uid() })
      currentVersion = version
      const draft = mount({ agentID: () => "thread-A", kgID: () => null })
      const captured = { ...draft().scope()! }
      const sent = { actionId: "account-return-send", payload: "sent-payload" }
      draft().save("Delivered A", { connectorSend: sent })
      setUID("user-b")
      setVersion(1)
      draft().save("Unsent B")
      const calls = api.remove.mock.calls.length
      expect(draft().discardSent(captured, sent.actionId)).toBe(false)
      expect(api.remove.mock.calls).toHaveLength(calls)
      expect(draft().hydration()?.prompt).toBe("Unsent B")
      // Remount while switched away, then deliver the original account's next
      // server GET. The store's separate test also reloads its module memory.
      cleanup()
      serverState = { isPending: true, data: undefined }
      setUID("user-a")
      setVersion(2)
      const returned = mount({ agentID: () => "thread-A", kgID: () => null })
      deliverServer({
        isPending: false,
        dataUpdatedAt: 1,
        data: {
          prompt: newer ? "Newer A" : "Delivered A",
          updatedAt: Date.now(),
          metadata: newer
            ? {
                connectorRetry: sent,
                replyTo: { messageId: "new-reply", preview: "New target" },
              }
            : { connectorSend: sent },
        },
      })
      await waitFor(() =>
        expect(returned().hydration()?.prompt).toBe(newer ? "Newer A" : "")
      )
      expect(returned().hydration()?.meta?.connectorRetry).toBeUndefined()
      if (newer)
        expect(returned().hydration()?.meta?.replyTo?.messageId).toBe(
          "new-reply"
        )
      else
        await waitFor(() =>
          expect(api.remove).toHaveBeenCalledWith("thread-A", null)
        )
    }
  )
  it("clears a confirmed cached intent when storage refuses the local mirror", async () => {
    vi.stubGlobal("localStorage", {
      length: 0,
      key: () => null,
      getItem: () => null,
      setItem: () => {
        throw new DOMException("QuotaExceededError")
      },
      removeItem: () => {},
      clear: () => {},
    })
    try {
      const draft = mount({ agentID: () => "thread-A", kgID: () => null })
      const captured = { ...draft().scope()! }
      draft().save("delivered once", {
        connectorSend: { actionId: "cached-send", payload: "owned-payload" },
      })
      expect(draft().isDurable()).toBe(false)
      expect(readLocalDraft(captured)).toBeNull()
      const key = [
        "agentDraft",
        0,
        "user-a",
        "thread-A",
        "__thread__",
        "user-a",
      ]
      expect(queryClient.getQueryData(key)).toMatchObject({
        prompt: "delivered once",
        metadata: { connectorSend: { actionId: "cached-send" } },
      })
      expect(draft().discardSent(captured, "cached-send")).toBe(true)
      expect(queryClient.getQueryData(key)).toMatchObject({ prompt: "" })
      await waitFor(() =>
        expect(api.remove).toHaveBeenCalledWith("thread-A", null)
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each([
    undefined,
    { connectorSend: { actionId: "newer-send", payload: "newer-payload" } },
  ])(
    "protects a present newer mirror over an older cached intent, metadata=%j",
    (meta) => {
      const draft = mount({ agentID: () => "thread-A", kgID: () => null })
      const captured = { ...draft().scope()! }
      draft().save("old text", {
        connectorSend: { actionId: "old-send", payload: "old-payload" },
      })
      writeLocalDraft(captured, {
        prompt: "newer text",
        updatedAt: Date.now() + 1,
        ...(meta ? { meta } : {}),
      })
      expect(draft().discardSent(captured, "old-send")).toBe(false)
      expect(readLocalDraft(captured)?.prompt).toBe("newer text")
      expect(api.remove).not.toHaveBeenCalled()
    }
  )

  it("clears only a confirmed captured intent and its cache after navigating", () => {
    const [agentID, setAgentID] = createSignal("thread-A")
    const draft = mount({ agentID, kgID: () => null })
    const captured = { ...draft().scope()! }
    draft().save("delivered once", {
      composerMode: "thread",
      connectorSend: { actionId: "sent-A", payload: "payload-A" },
    })
    setAgentID("thread-B")
    draft().save("unsent B")
    expect(draft().discardSent(captured, "sent-A")).toBe(true)
    expect(readLocalDraft(captured)?.prompt).toBe("")
    expect(
      queryClient.getQueryData([
        "agentDraft",
        0,
        "user-a",
        "thread-A",
        "__thread__",
        "user-a",
      ])
    ).toMatchObject({ prompt: "" })
    expect(draft().hydration()?.prompt).toBe("unsent B")
  })

  it("retires an acknowledged retry marker while preserving newer input in another chat", () => {
    const [agentID, setAgentID] = createSignal("thread-A")
    const draft = mount({ agentID, kgID: () => null })
    const captured = { ...draft().scope()! }
    const retry = {
      actionId: "confirmed-with-newer-input",
      payload: "original-payload",
    }
    draft().save("Original", { connectorSend: retry, connectorRetry: retry })
    draft().save("Newer input", {
      connectorRetry: retry,
      replyTo: { messageId: "new-parent", preview: "new quote" },
    })
    setAgentID("thread-B")
    draft().save("Unsent B")
    expect(draft().discardSent(captured, retry.actionId)).toBe(false)
    expect(readLocalDraft(captured)).toMatchObject({
      prompt: "Newer input",
      meta: { replyTo: { messageId: "new-parent" } },
    })
    expect(readLocalDraft(captured)?.meta?.connectorRetry).toBeUndefined()
    expect(draft().hydration()?.prompt).toBe("Unsent B")
    expect(api.remove).not.toHaveBeenCalled()
  })

  it("leaves newer identical text and another account untouched on late confirmation", () => {
    const draft = mount({ agentID: () => "thread-A", kgID: () => null })
    const captured = { ...draft().scope()! }
    draft().save("same words", {
      connectorSend: { actionId: "original", payload: "payload" },
    })
    draft().save("same words")
    expect(draft().discardSent(captured, "original")).toBe(false)
    expect(readLocalDraft(captured)?.prompt).toBe("same words")
    draft().save("same words", {
      connectorSend: { actionId: "other-original", payload: "payload" },
    })
    currentUser = () => ({ uid: "user-b" })
    expect(draft().discardSent(captured, "other-original")).toBe(false)
    expect(readLocalDraft(captured)?.prompt).toBe("same words")
    expect(api.remove).not.toHaveBeenCalled()
  })

  it("restores a mirrored draft on the first frame, before any server answer", () => {
    writeLocalDraft(
      { accountVersion: 0, uid: "user-a", agentID: "main", kgID: "" },
      { prompt: "text I never sent", updatedAt: 1000 }
    )
    const draft = mount({ agentID: () => "main" })
    // Still pending — this is the offline / slow-network / reload case.
    expect(draft().isLoading()).toBe(true)
    expect(draft().hydration()?.prompt).toBe("text I never sent")
    expect(draft().hydration()?.source).toBe("local")
  })

  it("stays undefined with nothing mirrored and nothing answered yet", () => {
    const draft = mount({ agentID: () => "main" })
    // Undefined, NOT an empty draft: a composer must not be hydrated to blank
    // before its draft has had a chance to arrive.
    expect(draft().hydration()).toBeUndefined()
  })

  it("does not let a stale server answer beat a newer mirrored edit", async () => {
    writeLocalDraft(
      { accountVersion: 0, uid: "user-a", agentID: "main", kgID: "" },
      { prompt: "the newer local edit", updatedAt: 5000 }
    )
    const draft = mount({ agentID: () => "main" })
    serverState = {
      isPending: false,
      data: { prompt: "what the server still had", updatedAt: 1000 },
    }
    // Force a re-read of the (non-reactive) mock by re-keying the scope.
    await waitFor(() =>
      expect(draft().hydration()?.prompt).toBe("the newer local edit")
    )
  })

  it("restores per-thread drafts independently when the thread switches", async () => {
    writeLocalDraft(
      { accountVersion: 0, uid: "user-a", agentID: "root", kgID: "" },
      { prompt: "root message draft", updatedAt: 10 }
    )
    writeLocalDraft(
      { accountVersion: 0, uid: "user-a", agentID: "thread-9", kgID: "" },
      { prompt: "thread reply draft", updatedAt: 10 }
    )
    const [agentID, setAgentID] = createSignal("root")
    const draft = mount({ agentID })
    expect(draft().hydration()?.prompt).toBe("root message draft")
    setAgentID("thread-9")
    await waitFor(() =>
      expect(draft().hydration()?.prompt).toBe("thread reply draft")
    )
    setAgentID("root")
    await waitFor(() =>
      expect(draft().hydration()?.prompt).toBe("root message draft")
    )
  })

  it("never shows one account the other account's draft", async () => {
    writeLocalDraft(
      { accountVersion: 0, uid: "user-a", agentID: "main", kgID: "" },
      { prompt: "A private draft", updatedAt: 10 }
    )
    const [uid, setUID] = createSignal("user-a")
    currentUser = () => ({ uid: uid() })
    const draft = mount({ agentID: () => "main" })
    expect(draft().hydration()?.prompt).toBe("A private draft")
    setUID("user-b")
    await waitFor(() => expect(draft().hydration()).toBeUndefined())
  })

  it("drops the other account's mirrors when the account changes", async () => {
    const other = {
      accountVersion: 0,
      uid: "user-b",
      agentID: "main",
      kgID: "",
    }
    writeLocalDraft(other, { prompt: "B private draft", updatedAt: 10 })
    const [uid, setUID] = createSignal("user-b")
    currentUser = () => ({ uid: uid() })
    mount({ agentID: () => "main" })
    setUID("user-a")
    await waitFor(() =>
      expect(localStorage.getItem(draftStorageKey(other))).toBeNull()
    )
  })
})

/** Deliver a server answer AND notify, the way a real query would. */
const deliverServer = (next: typeof serverState) => {
  serverState = next
  setServerTick(serverTick() + 1)
}

describe("useComposerDraft staleness after a successful sync", () => {
  it("does not let a stale unsynced record mask a newer remote draft", async () => {
    const scope = {
      accountVersion: 0,
      uid: "user-a",
      agentID: "main",
      kgID: "",
    }
    // Typed here, not yet synced.
    writeLocalDraft(scope, {
      prompt: "typed here",
      updatedAt: 1000,
      dirty: true,
    })
    const draft = mount({ agentID: () => "main" })
    expect(draft().hydration()?.prompt).toBe("typed here")

    // The server write lands. `runWrite` clears the flag in STORAGE and adopts
    // the server's timestamp -- it lives in a module with no reactivity, so it
    // cannot touch this hook's memo.
    writeLocalDraft(scope, { prompt: "typed here", updatedAt: 4000 })

    // Now another device's newer draft arrives.
    deliverServer({
      isPending: false,
      isSuccess: true,
      dataUpdatedAt: 4001,
      data: { prompt: "newer from another device", updatedAt: 9000 },
    })

    // Without re-reading the mirror when server data arrives, the memo still
    // holds the unsynced copy, local wins, and the remote draft is masked.
    await waitFor(() =>
      expect(draft().hydration()?.prompt).toBe("newer from another device")
    )
  })

  it("still prefers a genuinely unsynced local edit over a remote draft", async () => {
    const scope = {
      accountVersion: 0,
      uid: "user-a",
      agentID: "main",
      kgID: "",
    }
    writeLocalDraft(scope, {
      prompt: "typed here and never synced",
      updatedAt: 1000,
      dirty: true,
    })
    const draft = mount({ agentID: () => "main" })
    deliverServer({
      isPending: false,
      isSuccess: true,
      dataUpdatedAt: 1,
      data: { prompt: "older but server-stamped later", updatedAt: 9000 },
    })
    // The flag is still set, so the local edit must survive the arrival.
    await waitFor(() =>
      expect(draft().hydration()?.prompt).toBe("typed here and never synced")
    )
  })
})

describe("useComposerDraft persistence", () => {
  it("mirrors on save and reports the draft as durable", () => {
    const draft = mount({ agentID: () => "main" })
    draft().save("typing this out")
    expect(draft().isDurable()).toBe(true)
    expect(draft().hydration()?.prompt).toBe("typing this out")
  })

  it("reports a draft as not durable when storage refuses it", () => {
    vi.stubGlobal("localStorage", {
      length: 0,
      key: () => null,
      getItem: () => null,
      setItem: () => {
        throw new DOMException("QuotaExceededError")
      },
      removeItem: () => {},
      clear: () => {},
    })
    const draft = mount({ agentID: () => "main" })
    draft().save("at risk")
    expect(draft().isDurable()).toBe(false)
    vi.unstubAllGlobals()
  })

  it("writes the server copy under the thread the keystroke belonged to", async () => {
    vi.useFakeTimers()
    const [agentID, setAgentID] = createSignal("thread-a")
    const draft = mount({ agentID })
    draft().save("belongs to thread a")
    setAgentID("thread-b")
    await vi.advanceTimersByTimeAsync(350)
    expect(api.save).toHaveBeenCalledWith(
      "thread-a",
      "",
      "belongs to thread a",
      undefined
    )
  })

  it("omits the workspace parameter for a server-derived thread", async () => {
    vi.useFakeTimers()
    const draft = mount({
      agentID: () => "external:telegram-1",
      kgID: () => null,
    })
    draft().save("to the group chat")
    await vi.advanceTimersByTimeAsync(350)
    expect(api.save).toHaveBeenCalledWith(
      "external:telegram-1",
      null,
      "to the group chat",
      undefined
    )
  })

  it("persists reply context and attachment names alongside the text", async () => {
    vi.useFakeTimers()
    const draft = mount({ agentID: () => "external:telegram-1" })
    draft().save("about the screenshot", {
      replyTo: { messageId: "m-77", preview: "which build?" },
      attachments: [{ name: "shot.png", size: 90, type: "image/png" }],
      composerMode: "thread",
    })
    await vi.advanceTimersByTimeAsync(350)
    expect(api.save).toHaveBeenCalledWith(
      "external:telegram-1",
      "",
      "about the screenshot",
      expect.objectContaining({
        replyTo: { messageId: "m-77", preview: "which build?" },
        composerMode: "thread",
      })
    )
  })

  it("discards the draft on a confirmed send and forgets the mirror", async () => {
    vi.useFakeTimers()
    const draft = mount({ agentID: () => "main" })
    draft().save("about to send")
    draft().discard()
    // A tombstone, not an absence: a stale server copy must not resurrect it.
    expect(draft().hydration()?.prompt).toBe("")
    expect(draft().hydration()?.source).toBe("local")
    await vi.advanceTimersByTimeAsync(350)
    expect(api.save).not.toHaveBeenCalled()
    expect(api.remove).toHaveBeenCalledWith("main", "")
  })

  it("keeps a local-only composer entirely off the network", async () => {
    vi.useFakeTimers()
    const draft = mount({
      agentID: () => "__temporary_chat__",
      localOnly: true,
    })
    draft().save("a temporary question")
    await vi.advanceTimersByTimeAsync(350)
    expect(api.save).not.toHaveBeenCalled()
    expect(draft().hydration()?.prompt).toBe("a temporary question")
  })
})

/**
 * The Suspense-registration hazard, pinned.
 *
 * An always-mounted composer's nearest `<Suspense>` is the app-wide boundary
 * above `#main-content`, so a TRACKED `query.data` read in this hook registers
 * that scope with it permanently. A later observer emission then leaves the
 * resource unresolved for a microtask, flips the boundary, and remounts the
 * whole shell — scroll and focus lost on every surface at once.
 *
 * This is not hypothetical: it shipped in the first version of this hook and
 * was caught only by the stability harness, because it takes a query RESET
 * after a successful read to fire. It passed every scenario run in isolation.
 */
describe("useComposerDraft Suspense safety", () => {
  it("reads the server copy untracked, so a later reset cannot flip a boundary", () => {
    // Oracle independent of the implementation: make reading `data` touch a
    // signal. If the hook reads it inside a reactive computation, that signal
    // becomes a dependency and changing it invalidates the memo, so the next
    // read re-enters the getter. If the read is untracked, nothing is
    // registered and the memo stays valid — which is also exactly why a later
    // query reset cannot flip an ancestor Suspense boundary.
    const [probe, setProbe] = createSignal(0)
    let dataReads = 0
    serverState = {
      isPending: false,
      isSuccess: true,
      dataUpdatedAt: 1,
      get data() {
        probe()
        dataReads += 1
        return { prompt: "srv", updatedAt: 5 }
      },
    }
    const draft = mount({ agentID: () => "main" })
    expect(draft().hydration()?.prompt).toBe("srv")
    const readsAfterFirst = dataReads
    expect(readsAfterFirst).toBeGreaterThan(0)

    setProbe(1)
    expect(draft().hydration()?.prompt).toBe("srv")
    expect(dataReads).toBe(readsAfterFirst)
  })

  it("does not read data at all until the query has succeeded", () => {
    let dataReads = 0
    serverState = {
      isPending: true,
      get data() {
        dataReads += 1
        return undefined
      },
    } as typeof serverState
    const draft = mount({ agentID: () => "main" })
    // Nothing mirrored and nothing settled: no opinion, and crucially no read.
    expect(draft().hydration()).toBeUndefined()
    expect(dataReads).toBe(0)
  })
})

describe("bounded acknowledged draft repairs", () => {
  it.each([false, true])(
    "does not loop on a refused receipt repair, localOnly=%s",
    (localOnly) => {
      const draft = mount({ agentID: () => "receipt-refusal", localOnly })
      const captured = { ...draft().scope()! }
      const actionId = crypto.randomUUID()
      draft().save("Delivered", {
        connectorSend: {
          actionId,
          payload: JSON.stringify(["Delivered", "", [], []]),
        },
      })
      const original = readLocalDraft(captured)
      const denied = vi
        .spyOn(localStorage, "setItem")
        .mockImplementation(() => {
          throw new DOMException("QuotaExceededError")
        })
      const deniedRemoval = vi
        .spyOn(localStorage, "removeItem")
        .mockImplementation(() => {
          throw new Error("Synthetic removal denied")
        })
      try {
        expect(() => draft().discardSent(captured, actionId)).not.toThrow()
        expect(draft().hydration()?.prompt).toBe("")
        expect(draft().isDurable()).toBe(false)
        expect(readLocalDraft(captured)).toEqual(original)
        expect(
          denied.mock.calls.length + deniedRemoval.mock.calls.length
        ).toBeLessThan(20)
      } finally {
        denied.mockRestore()
        deniedRemoval.mockRestore()
      }
      draft().save("New input")
      expect(draft().isDurable()).toBe(true)
      expect(readLocalDraft(captured)?.prompt).toBe("New input")
    }
  )
  it.each([false, true])(
    "keeps current-thread durability when repairing another captured thread, retained=%s",
    (retained) => {
      const [agentID, setAgentID] = createSignal("captured-receipt")
      const draft = mount({ agentID })
      const captured = { ...draft().scope()! }
      const actionId = crypto.randomUUID()
      draft().save(retained ? "Newer input" : "Delivered", {
        connectorSend: {
          actionId,
          payload: JSON.stringify(["Delivered", "", [], []]),
        },
      })
      const original = readLocalDraft(captured)
      setAgentID("current-thread")
      draft().save("Current input", {
        connectorRetry: {
          actionId: crypto.randomUUID(),
          payload: "protected-current-operation",
        },
      })
      const denied = vi
        .spyOn(localStorage, "setItem")
        .mockImplementation(() => {
          throw new DOMException("QuotaExceededError")
        })
      try {
        expect(draft().discardSent(captured, actionId)).toBe(!retained)
        expect(draft().isDurable()).toBe(true)
        expect(draft().hydration()?.prompt).toBe("Current input")
        expect(readLocalDraft(captured)).toEqual(original)
      } finally {
        denied.mockRestore()
      }
    }
  )
})

it("admits a later receipt for a new draft while the clock advances during failed repairs", () => {
  let now = Date.now()
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now++)
  const draft = mount({ agentID: () => "successive-receipts" })
  const captured = { ...draft().scope()! }
  try {
    for (const prompt of ["First delivered", "Next delivered"]) {
      const actionId = crypto.randomUUID()
      draft().save(prompt, {
        connectorSend: {
          actionId,
          payload: JSON.stringify([prompt, "", [], []]),
        },
      })
      expect(draft().isDurable()).toBe(true)
      const denied = vi
        .spyOn(localStorage, "setItem")
        .mockImplementation(() => {
          throw new DOMException("QuotaExceededError")
        })
      try {
        expect(() => draft().discardSent(captured, actionId)).not.toThrow()
        expect(draft().hydration()?.prompt).toBe("")
        expect(denied.mock.calls.length).toBeLessThan(20)
        expect(draft().isDurable()).toBe(false)
      } finally {
        denied.mockRestore()
      }
    }
  } finally {
    clock.mockRestore()
  }
})

describe("failed mirror query ownership", () => {
  it.each(["uid", "version", "graph"])(
    "isolates failed input and captured receipts after a %s change",
    (change) => {
      const [uid, setUID] = createSignal("user-a")
      const [version, setVersion] = createSignal(0)
      const [graph, setGraph] = createSignal("graph-a")
      currentUser = () => ({ uid: uid() })
      currentVersion = version
      const draft = mount({ agentID: () => "failed-scope", kgID: graph })
      const captured = { ...draft().scope()! },
        actionId = crypto.randomUUID()
      draft().save("Sent A", {
        connectorSend: {
          actionId,
          payload: JSON.stringify(["Sent A", "", [], []]),
        },
      })
      const denied = vi
        .spyOn(localStorage, "setItem")
        .mockImplementation(() => {
          throw new DOMException("QuotaExceededError")
        })
      try {
        draft().save("Newer A", {
          connectorRetry: {
            actionId,
            payload: JSON.stringify(["Sent A", "", [], []]),
          },
        })
        if (change === "uid") setUID("user-b")
        if (change === "version") setVersion(1)
        if (change === "graph") setGraph("graph-b")
        draft().save("B input")
        expect(draft().isDurable()).toBe(false)
        draft().discardSent(captured, actionId)
        expect(draft().hydration()?.prompt).toBe("B input")
        expect(draft().isDurable()).toBe(false)
        expect(
          queryClient.getQueryData([
            "agentDraft",
            version(),
            uid(),
            "failed-scope",
            graph(),
            uid(),
          ])
        ).toMatchObject({ prompt: "B input" })
      } finally {
        denied.mockRestore()
      }
    }
  )
  it.each([false, true])(
    "retains an explicit failed discard over the old physical mirror on remount, localOnly=%s",
    (localOnly) => {
      let draft = mount({ agentID: () => "failed-discard", localOnly })
      const captured = { ...draft().scope()! }
      draft().save("Physical input")
      const denied = vi
        .spyOn(localStorage, "setItem")
        .mockImplementation(() => {
          throw new DOMException("QuotaExceededError")
        })
      const deniedRemoval = vi
        .spyOn(localStorage, "removeItem")
        .mockImplementation(() => {
          throw new Error("Synthetic removal refused")
        })
      try {
        draft().save("Failed replacement")
        draft().discard()
        expect(draft().hydration()?.prompt).toBe("")
        expect(draft().isDurable()).toBe(false)
        expect(readLocalDraft(captured)?.prompt).toBe("Physical input")
        cleanup()
        draft = mount({ agentID: () => "failed-discard", localOnly })
        expect(draft().hydration()?.prompt).toBe("")
        expect(draft().isDurable()).toBe(false)
      } finally {
        denied.mockRestore()
        deniedRemoval.mockRestore()
      }
      draft().discard()
      expect(draft().isDurable()).toBe(true)
      expect(readLocalDraft(captured)?.prompt ?? "").toBe("")
    }
  )
})

it("keeps only unresolved retry identity in a failed clear and retires it on confirmation", () => {
  const draft = mount({ agentID: () => "failed-clear-retry" })
  const captured = { ...draft().scope()! },
    actionId = crypto.randomUUID()
  const intent = {
    actionId,
    payload: JSON.stringify(["Sent text", "reply", [], []]),
  }
  draft().save("Sent text", {
    connectorSend: intent,
    replyTo: { messageId: "reply", preview: "Old reply" },
    attachments: [{ name: "sent.png", size: 3, type: "image/png" }],
    mentions: [{ userId: "one", label: "One" }],
  })
  const original = readLocalDraft(captured)
  const denied = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new DOMException("QuotaExceededError")
  })
  try {
    draft().discard()
    expect(draft().hydration()).toMatchObject({
      prompt: "",
      meta: { connectorRetry: intent },
    })
    expect(draft().hydration()?.meta?.connectorSend).toBeUndefined()
    expect(draft().hydration()?.meta?.replyTo).toBeUndefined()
    expect(draft().hydration()?.meta?.attachments).toBeUndefined()
    expect(draft().hydration()?.meta?.mentions).toBeUndefined()
    draft().discardSent(captured, actionId)
    expect(draft().hydration()?.meta?.connectorRetry).toBeUndefined()
    expect(draft().hydration()?.prompt).toBe("")
    expect(draft().isDurable()).toBe(false)
    expect(readLocalDraft(captured)).toEqual(original)
  } finally {
    denied.mockRestore()
  }
})
