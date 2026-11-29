import { flush } from "solid-js"
/// <reference lib="dom" />
/**
 * Draft durability for the DITTO composer (root message and thread replies).
 *
 * `ComposeProvider` and the real `usePromptStorage`/`composerDrafts` run here;
 * only the server GET and the draft endpoints are stubbed. The cases below are
 * the ones that were losing unsent text: the only copy of a draft was the
 * server's, written after a 300 ms debounce, so a reload inside that window
 * lost the tail of what was typed and an offline save lost all of it.
 */
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ComposeProvider, useComposeContext } from "./ComposeContext"
import {
  clearPendingAgentThread,
  newThreadDraftAgentID,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import {
  consumeComposerPrefill,
  queueComposerPrefill,
} from "@/lib/pendingComposerPrefill"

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
let server: {
  isPending: boolean
  data: { prompt: string; updatedAt: number } | undefined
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
    alias: "main",
    kgID: "",
    status: "main",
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
  return { compose: () => compose, view }
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  api.save.mockClear()
  api.remove.mockClear()
  currentUser = () => ({ uid: "user-a" })
  currentVersion = () => 0
  activeThread = () => null
  // Pending and never resolving: the reload / offline / slow-network case.
  server = { isPending: true, data: undefined }
  queryClient = new QueryClient()
})

afterEach(() => {
  clearPendingAgentThread()
  cleanup()
  flush()
  queryClient.clear()
  vi.useRealTimers()
})

// DITTO-3043: a New Thread has no thread id yet, and its composer used Main's.
describe("New Thread drafts", () => {
  const openNewThread = (agentId: string) => {
    startNewAgentThread({ agentId, agentName: agentId })
    flush()
  }
  const openMain = () => {
    clearPendingAgentThread()
    flush()
  }

  it("keeps Main's draft and each agent's New Thread draft apart", () => {
    const { compose } = mountComposer()
    compose().setMessage("for Ditto")
    flush()
    openNewThread("research")
    expect(compose().message()).toBe("")
    compose().setMessage("for research")
    flush()
    openNewThread("planning")
    expect(compose().message()).toBe("")
    openNewThread("research")
    expect(compose().message()).toBe("for research")
    openMain()
    expect(compose().message()).toBe("for Ditto")
  })

  it("restores both after a reload", async () => {
    const first = mountComposer()
    first.compose().setMessage("for Ditto")
    flush()
    openNewThread("research")
    first.compose().setMessage("for research")
    flush()
    first.view.unmount()
    clearPendingAgentThread()
    const second = mountComposer()
    await waitFor(() => expect(second.compose().message()).toBe("for Ditto"))
    openNewThread("research")
    expect(second.compose().message()).toBe("for research")
  })

  it("consumes only its own draft on send", () => {
    const { compose } = mountComposer()
    compose().setMessage("for Ditto")
    flush()
    openNewThread("research")
    compose().setMessage("first message")
    flush()
    compose().setMessage("")
    flush()
    openMain()
    expect(compose().message()).toBe("for Ditto")
    openNewThread("research")
    expect(compose().message()).toBe("")
  })

  it("never writes a thread that does not exist to the server", async () => {
    vi.useFakeTimers()
    const { compose } = mountComposer()
    openNewThread("research")
    compose().setMessage("for research")
    flush()
    await vi.advanceTimersByTimeAsync(1000)
    expect(api.save).not.toHaveBeenCalled()
  })

  it("shares Main's draft when the target is Main itself", () => {
    expect(
      newThreadDraftAgentID({ agentId: "main", agentName: "Ditto", main: true })
    ).toBeNull()
    expect(newThreadDraftAgentID(null)).toBeNull()
  })

  it("applies a starter queued for the New Thread, not to Main", () => {
    const { compose } = mountComposer()
    openNewThread("research")
    queueComposerPrefill("user-a", newThreadDraftAgentID()!, "starter")
    openMain()
    expect(compose().message()).toBe("")
    openNewThread("research")
    expect(compose().message()).toBe("starter")
  })
})

describe("Ditto composer draft durability", () => {
  it("keeps a queued starter when the restored destination already has a draft", async () => {
    const first = mountComposer()
    first.compose().setMessage("Existing main draft")
    flush()

    first.view.unmount()
    queueComposerPrefill("user-a", "main", "Template starter")
    const second = mountComposer()
    await waitFor(() =>
      expect(second.compose().message()).toBe("Existing main draft")
    )

    flush()
    expect(consumeComposerPrefill("user-a", "main")).toBe("Template starter")
  })

  it("restores the exact draft after a reload, with no server answer at all", async () => {
    const first = mountComposer()
    first.compose().setMessage("a prompt I never got to send")
    flush()

    first.view.unmount()
    // A reload keeps nothing in memory. The server query is still pending and
    // will never resolve here, so anything restored came from local storage.
    const second = mountComposer()
    await waitFor(() =>
      expect(second.compose().message()).toBe("a prompt I never got to send")
    )
  })

  it("restores a draft typed and reloaded INSIDE the debounce window", async () => {
    vi.useFakeTimers()

    const first = mountComposer()
    first.compose().setMessage("typed and reloaded immediately")
    flush()

    // Not one network write has happened yet — this is exactly the window in
    // which the old server-only draft was lost.

    flush()
    expect(api.save).not.toHaveBeenCalled()
    first.view.unmount()
    vi.useRealTimers()

    const second = mountComposer()
    await waitFor(() =>
      expect(second.compose().message()).toBe("typed and reloaded immediately")
    )
  })

  it("restores a draft whose save failed because the device was offline", async () => {
    vi.useFakeTimers()
    api.save.mockResolvedValue({ err: new Error("offline") })
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})

    const first = mountComposer()
    first.compose().setMessage("written with no connection")
    flush()

    await vi.advanceTimersByTimeAsync(400)
    flush()

    flush()
    expect(api.save).toHaveBeenCalled()
    first.view.unmount()
    vi.useRealTimers()
    errors.mockRestore()

    const second = mountComposer()
    await waitFor(() =>
      expect(second.compose().message()).toBe("written with no connection")
    )
  })

  it("keeps in-progress typing when a stale server draft lands late", async () => {
    const { compose } = mountComposer()

    compose().setMessage("what I am typing right now")
    flush()

    // The GET resolves afterwards with an older copy.
    server = {
      isPending: false,
      data: { prompt: "a draft from an hour ago", updatedAt: 1 },
    }
    await waitFor(() =>
      expect(compose().message()).toBe("what I am typing right now")
    )

    flush()
    expect(compose().message()).not.toContain("an hour ago")
  })

  it("ignores a clock-skewed server draft while the user is typing", async () => {
    // `updatedAt` comes from the SERVER clock and the local mirror from
    // Date.now(), so skew can make a stale server copy look newer. The
    // userHasTyped guard is what stops that from clearing live text — this
    // pins it, because the merge rule alone would hand the win to the server.
    const { compose } = mountComposer()

    compose().setMessage("what I am typing right now")
    flush()

    server = {
      isPending: false,
      data: {
        prompt: "a stale draft from another device",
        updatedAt: Date.now() + 60_000,
      },
    }
    await waitFor(() =>
      expect(compose().message()).toBe("what I am typing right now")
    )

    flush()
    expect(compose().message()).not.toContain("stale")
  })

  it("keeps the root and a thread reply in separate drafts", async () => {
    const [thread, setThread] = createSignal<string | null>(null)
    activeThread = thread
    const { compose } = mountComposer()

    compose().setMessage("root composer text")
    flush()

    setThread("thread-42")
    await waitFor(() => expect(compose().message()).toBe(""))

    compose().setMessage("thread reply text")
    flush()

    setThread(null)
    await waitFor(() => expect(compose().message()).toBe("root composer text"))
    setThread("thread-42")
    await waitFor(() => expect(compose().message()).toBe("thread reply text"))
  })

  it("restores a thread reply draft after a reload, under its own thread", async () => {
    activeThread = () => "thread-42"

    const first = mountComposer()
    first.compose().setMessage("unsent reply in a thread")
    flush()

    first.view.unmount()

    const second = mountComposer()
    await waitFor(() =>
      expect(second.compose().message()).toBe("unsent reply in a thread")
    )
  })

  it("never restores one account's draft into another account", async () => {
    const first = mountComposer()
    first.compose().setMessage("A's private prompt")
    flush()

    first.view.unmount()

    currentUser = () => ({ uid: "user-b" })
    currentVersion = () => 1
    const second = mountComposer()
    await waitFor(() => expect(second.compose().message()).toBe(""))

    flush()
    expect(second.compose().message()).not.toContain("private")
  })

  it("clears the draft on a confirmed send and does not bring it back", async () => {
    const first = mountComposer()
    first.compose().setMessage("this one gets sent")
    flush()

    // SendMessage blanks the composer once the send has committed.
    first.compose().setMessage("")
    flush()

    await waitFor(() => expect(api.remove).toHaveBeenCalled())
    first.view.unmount()

    const second = mountComposer()
    await waitFor(() => expect(second.compose().message()).toBe(""))
  })

  it("retains the draft when a failed send restores it to the composer", async () => {
    const first = mountComposer()
    first.compose().setMessage("attempted send")
    flush()

    first.compose().setMessage("")
    flush()
    flush() // optimistic clear
    first.compose().setMessage("attempted send")
    flush()
    flush() // rollback restores it
    first.view.unmount()

    const second = mountComposer()
    await waitFor(() =>
      expect(second.compose().message()).toBe("attempted send")
    )
  })

  it("does not store an in-progress message edit as the thread's draft", async () => {
    const first = mountComposer()
    first.compose().setMessage("the real draft")
    flush()

    first.compose().beginMessageEdit("pair-1", "an older message")
    flush()

    first.compose().setMessage("rewriting the older message")
    flush()

    first.view.unmount()

    // An abandoned edit must not resurface as the thread's draft on reload.
    const second = mountComposer()
    await waitFor(() =>
      expect(second.compose().message()).toBe("the real draft")
    )
  })
})
