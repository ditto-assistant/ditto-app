import { flush } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ComposeProvider, useComposeContext } from "./ComposeContext"
import { retainedDirtyDrafts } from "@/lib/draftSessionRetention"
import {
  loadPendingDeletesForAccount,
  rememberDeletedMessage,
  resetPendingMessageDeletesForTesting,
} from "@/lib/pendingMessageDeletes"

const api = vi.hoisted(() => ({
  save: vi.fn(
    async (..._args: unknown[]) => ({ ok: {} }) as { ok?: unknown; err?: Error }
  ),
  remove: vi.fn(
    async (..._args: unknown[]) => ({ ok: {} }) as { ok?: unknown; err?: Error }
  ),
}))

let currentUser: () => { uid: string } | null
let currentVersion: () => number
let activeThread: () => string | null
let activeKg: () => string
let server: {
  isPending: boolean
  data: { prompt: string; updatedAt: number; metadata?: unknown } | undefined
}

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => currentUser(),
    accountScopedStateVersion: () => currentVersion(),
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => activeThread() }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    alias: activeKg() ? "space" : "main",
    kgID: activeKg(),
    status: activeKg() ? "space" : "main",
    label: "Main memory",
    canWrite: true,
    ready: true,
  }),
}))
vi.mock("@/api/userDrafts", () => ({
  AgentDraftSchema: {},
  agentDraftPath: (id: string, kg: string | null) => `/draft/${id}?kg=${kg}`,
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
      return server.isPending
    },
    get isSuccess() {
      return !server.isPending && server.data !== undefined
    },
    get dataUpdatedAt() {
      return !server.isPending && server.data !== undefined
        ? server.data.updatedAt || 1
        : 0
    },
    get data() {
      return server.data
    },
    error: null,
  }),
}))

type ComposeValue = ReturnType<typeof useComposeContext>

let queryClient: QueryClient

const mountComposer = () => {
  let compose!: ComposeValue
  const Probe = () => {
    compose = useComposeContext()
    return null
  }
  const view = render(() => (
    <QueryClientProvider client={queryClient}>
      <ComposeProvider>
        <Probe />
      </ComposeProvider>
    </QueryClientProvider>
  ))
  return { compose, unmount: view.unmount }
}

describe("ComposeContext message reply draft durability", () => {
  beforeEach(() => {
    localStorage.clear()
    retainedDirtyDrafts.clear()
    api.save.mockClear()
    api.remove.mockClear()
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    server = { isPending: false, data: undefined }
  })

  afterEach(() => {
    cleanup()
    resetPendingMessageDeletesForTesting()
    localStorage.clear()
    retainedDirtyDrafts.clear()
  })

  it("persists reply target alongside draft across reload and isolates threads/workspaces/accounts", () => {
    const [user, setUser] = createSignal<{ uid: string } | null>({
      uid: "user-a",
    })
    const [version, setVersion] = createSignal(1)
    const [thread, setThread] = createSignal<string | null>("main")
    const [kg, setKg] = createSignal("")
    currentUser = user
    currentVersion = version
    activeThread = thread
    activeKg = kg

    const first = mountComposer()
    first.compose.setMessage("Use this value")
    first.compose.beginMessageReply({
      pairID: "pair-1",
      role: "assistant",
      preview: "MARIGOLD-73",
      author: "Ditto",
    })
    flush()
    expect(first.compose.message()).toBe("Use this value")
    expect(first.compose.replyingTo()).toEqual({
      pairID: "pair-1",
      role: "assistant",
      preview: "MARIGOLD-73",
      author: "Ditto",
    })

    // Unmount and remount to simulate reload: both text and reply pointer return
    // without storing plaintext preview in draft metadata.
    first.unmount()
    const reloaded = mountComposer()
    flush()
    expect(reloaded.compose.message()).toBe("Use this value")
    expect(reloaded.compose.replyingTo()).toEqual({
      pairID: "pair-1",
      role: "assistant",
      preview: "",
    })

    // Switching threads clears the active reply target and restores it on return.
    setThread("agent-2")
    flush()
    expect(reloaded.compose.replyingTo()).toBeNull()
    expect(reloaded.compose.message()).toBe("")

    setThread("main")
    flush()
    expect(reloaded.compose.replyingTo()?.pairID).toBe("pair-1")
    expect(reloaded.compose.message()).toBe("Use this value")

    // Switching workspace isolates reply targets.
    setKg("app_team_user-a")
    flush()
    expect(reloaded.compose.replyingTo()).toBeNull()
    setKg("")
    flush()
    expect(reloaded.compose.replyingTo()?.pairID).toBe("pair-1")

    // Switching account clears reply target without leaking across accounts.
    setUser({ uid: "user-b" })
    setVersion(2)
    flush()
    expect(reloaded.compose.replyingTo()).toBeNull()
    expect(reloaded.compose.message()).toBe("")
  })

  it("replaces and clears reply target while preserving draft text and attachments", () => {
    const [user] = createSignal<{ uid: string } | null>({ uid: "user-a" })
    const [version] = createSignal(1)
    const [thread] = createSignal<string | null>("main")
    const [kg] = createSignal("")
    currentUser = user
    currentVersion = version
    activeThread = thread
    activeKg = kg

    const { compose } = mountComposer()
    const doc = new File(["notes"], "notes.txt", { type: "text/plain" })
    compose.setMessage("Keep my draft")
    compose.setDocuments([doc])
    compose.beginMessageReply({
      pairID: "pair-1",
      role: "assistant",
      preview: "First target",
      author: "Ditto",
    })
    flush()

    // Selecting a second target replaces the quote without touching text/attachments.
    compose.beginMessageReply({
      pairID: "pair-2",
      role: "user",
      preview: "Second target",
      author: "You",
    })
    flush()
    expect(compose.replyingTo()?.pairID).toBe("pair-2")
    expect(compose.replyingTo()?.role).toBe("user")
    expect(compose.message()).toBe("Keep my draft")
    expect(compose.documents()).toEqual([doc])

    // Clearing the quote preserves text and attachments.
    compose.clearMessageReply()
    flush()
    expect(compose.replyingTo()).toBeNull()
    expect(compose.message()).toBe("Keep my draft")
    expect(compose.documents()).toEqual([doc])
  })

  it("cancelling an edit restores the prior reply target", () => {
    const [user] = createSignal<{ uid: string } | null>({ uid: "user-a" })
    const [version] = createSignal(1)
    const [thread] = createSignal<string | null>("main")
    const [kg] = createSignal("")
    currentUser = user
    currentVersion = version
    activeThread = thread
    activeKg = kg

    const { compose } = mountComposer()
    compose.setMessage("Draft reply")
    compose.beginMessageReply({
      pairID: "pair-1",
      role: "assistant",
      preview: "Original answer",
      author: "Ditto",
    })
    flush()

    compose.beginMessageEdit("pair-latest", "Old user prompt")
    flush()
    expect(compose.editingMessage()?.pairID).toBe("pair-latest")
    expect(compose.replyingTo()).toBeNull()

    compose.cancelMessageEdit()
    flush()
    expect(compose.editingMessage()).toBeNull()
    expect(compose.message()).toBe("Draft reply")
    expect(compose.replyingTo()?.pairID).toBe("pair-1")
  })

  it("applies late server hydration marking a selected reply target unavailable", () => {
    const [user] = createSignal<{ uid: string } | null>({ uid: "user-a" })
    const [version] = createSignal(1)
    const [thread] = createSignal<string | null>("main")
    const [kg] = createSignal("")
    const [serverPending, setServerPending] = createSignal(true)
    const [serverData, setServerData] = createSignal<
      { prompt: string; updatedAt: number; metadata?: unknown } | undefined
    >(undefined)
    currentUser = user
    currentVersion = version
    activeThread = thread
    activeKg = kg
    server = {
      get isPending() {
        return serverPending()
      },
      get data() {
        return serverData()
      },
    }

    const { compose } = mountComposer()
    compose.setMessage("Follow-up while draft loads")
    compose.beginMessageReply({
      pairID: "pair-deleted",
      role: "assistant",
      preview: "Stale client preview",
      author: "Ditto",
    })
    flush()
    expect(compose.replyingTo()?.preview).toBe("Stale client preview")
    expect(compose.replyingTo()?.available).toBeUndefined()

    setServerData({
      prompt: "Follow-up while draft loads",
      updatedAt: Date.now() + 1000,
      metadata: {
        replyTo: {
          messageId: "pair-deleted",
          role: "assistant",
          available: false,
          preview: "",
        },
      },
    })
    setServerPending(false)
    flush()

    expect(compose.message()).toBe("Follow-up while draft loads")
    expect(compose.replyingTo()).toEqual({
      pairID: "pair-deleted",
      role: "assistant",
      available: false,
      preview: "",
    })
  })

  describe("when the message being replied to is deleted here", () => {
    const [thread, setThread] = createSignal<string | null>("main")
    const reply = (pairID: string) => ({
      pairID,
      role: "assistant" as const,
      preview: "MARIGOLD-73",
      author: "Ditto",
    })
    const gone = (pairID: string) => ({
      pairID,
      role: "assistant",
      preview: "",
      available: false,
    })
    const open = (id: string) => {
      setThread(id)
      flush()
    }
    const remove = (pairID: string) => {
      rememberDeletedMessage(pairID)
      flush()
    }

    beforeEach(() => {
      setThread("main")
      flush()
      currentUser = () => ({ uid: "user-a" })
      currentVersion = () => 1
      activeThread = thread
      activeKg = () => ""
      loadPendingDeletesForAccount("user-a")
    })

    it("marks the reply unavailable at once and keeps the text", () => {
      const { compose } = mountComposer()
      compose.setMessage("My answer")
      compose.beginMessageReply(reply("pair-1"))
      flush()

      remove("pair-2")
      expect(compose.replyingTo()).toEqual(reply("pair-1"))

      remove("pair-1")
      expect(compose.replyingTo()).toEqual(gone("pair-1"))
      expect(compose.message()).toBe("My answer")

      compose.clearMessageReply()
      flush()
      expect(compose.replyingTo()).toBeNull()
      expect(compose.message()).toBe("My answer")
    })

    it("marks a reply waiting in another chat", () => {
      const { compose } = mountComposer()
      compose.setMessage("My answer")
      compose.beginMessageReply(reply("pair-1"))
      flush()

      open("thread-b")
      expect(compose.replyingTo()).toBeNull()
      remove("pair-1")
      open("main")

      expect(compose.message()).toBe("My answer")
      expect(compose.replyingTo()).toEqual(gone("pair-1"))
    })

    it("marks the reply of a draft set aside during an edit", () => {
      const { compose } = mountComposer()
      compose.setMessage("My answer")
      compose.beginMessageReply(reply("pair-1"))
      flush()
      compose.beginMessageEdit("pair-9", "Sent earlier")
      flush()

      remove("pair-1")
      expect(compose.replyingTo()).toBeNull()
      expect(compose.message()).toBe("Sent earlier")

      compose.cancelMessageEdit()
      flush()
      expect(compose.message()).toBe("My answer")
      expect(compose.replyingTo()).toEqual(gone("pair-1"))
    })
  })
})
