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
import { FLAG_COMPOSER_FINISHED_STREAM_DRAFT_GUARD } from "@/api/features"
import { featuresQueryKey } from "@/hooks/useFeatures"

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
    get isSuccess() {
      return !server.isPending && server.data !== undefined
    },
    get dataUpdatedAt() {
      return server.data?.updatedAt ?? 0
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

  it("clears the unsent draft when clicking New Thread again for the same agent (DITTO-2586)", () => {
    const { compose } = mountComposer()
    compose().setMessage("kept on Main")
    flush()
    openNewThread("main")
    expect(compose().message()).toBe("")
    compose().setMessage("DRAFT2108 do not send")
    compose().setImages([new File(["img"], "photo.png", { type: "image/png" })])
    compose().setDocuments([
      new File(["doc"], "notes.pdf", { type: "application/pdf" }),
    ])
    compose().setAudios([new File(["aud"], "clip.wav", { type: "audio/wav" })])
    flush()
    expect(compose().message()).toBe("DRAFT2108 do not send")
    expect(compose().images()).toHaveLength(1)
    expect(compose().documents()).toHaveLength(1)
    expect(compose().audios()).toHaveLength(1)

    // Starting another New Thread for the same agent starts clean instead of
    // carrying the unsent draft or its attachments forward.
    openNewThread("main")
    expect(compose().message()).toBe("")
    expect(compose().images()).toEqual([])
    expect(compose().documents()).toEqual([])
    expect(compose().audios()).toEqual([])

    // Main's own draft stays untouched.
    openMain()
    expect(compose().message()).toBe("kept on Main")
  })

  it("clears an abandoned New Thread draft when opening a fresh New Thread (DITTO-2586)", () => {
    const { compose } = mountComposer()
    compose().setMessage("kept on Main")
    flush()
    startNewAgentThread(
      { agentId: "main", agentName: "Ditto" },
      { fresh: true }
    )
    flush()
    compose().setMessage("abandoned draft")
    flush()

    // Leave to Main, then click New Thread again with fresh: true.
    openMain()
    expect(compose().message()).toBe("kept on Main")

    startNewAgentThread(
      { agentId: "main", agentName: "Ditto" },
      { fresh: true }
    )
    flush()
    expect(compose().message()).toBe("")

    // Reloading afterwards does not resurrect the discarded New Thread draft.
    openMain()
    expect(compose().message()).toBe("kept on Main")
    openNewThread("main")
    expect(compose().message()).toBe("")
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
    const rootFile = new File(["root"], "root.md", { type: "text/markdown" })
    compose().setDocuments([rootFile])
    flush()

    setThread("thread-42")
    await waitFor(() => expect(compose().message()).toBe(""))
    expect(compose().documents()).toEqual([])

    compose().setMessage("thread reply text")
    const replyFile = new File(["reply"], "reply.md", { type: "text/markdown" })
    compose().setDocuments([replyFile])
    flush()

    setThread(null)
    await waitFor(() => expect(compose().message()).toBe("root composer text"))
    expect(compose().documents()).toEqual([rootFile])
    setThread("thread-42")
    await waitFor(() => expect(compose().message()).toBe("thread reply text"))
    expect(compose().documents()).toEqual([replyFile])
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

  it("does not rehydrate a cleared hydrated draft when composer_finished_stream_draft_guard is on", async () => {
    queryClient.setQueryData(featuresQueryKey("user-a"), {
      features: { [FLAG_COMPOSER_FINISHED_STREAM_DRAFT_GUARD]: true },
    })

    // Seed local mirror directly so ComposeProvider hydrates it without typing.
    localStorage.setItem(
      'ditto:composer-draft:v1:[0,"user-a","main",""]',
      JSON.stringify({ prompt: "hydrated draft to send", updatedAt: 1000 })
    )
    server = {
      isPending: false,
      data: { prompt: "hydrated draft to send", updatedAt: 1000 },
    }

    const { compose } = mountComposer()
    await waitFor(() =>
      expect(compose().message()).toBe("hydrated draft to send")
    )

    // User sends the hydrated draft without typing anything else first.
    compose().setMessage("")
    flush()
    expect(compose().message()).toBe("")

    // Simulate local mirror loss (for example quota eviction) followed by a
    // late server draft update carrying the already-sent text.
    localStorage.clear()
    server = {
      isPending: false,
      data: { prompt: "hydrated draft to send", updatedAt: 2000 },
    }
    queryClient.setQueryData(
      ["agentDraft", 0, "user-a", "main", "", "user-a"],
      {
        agentID: "main",
        kgID: "",
        prompt: "hydrated draft to send",
        updatedAt: 2000,
      }
    )
    // useQueryCacheRevision notifies via setTimeout(0).
    await new Promise((resolve) => setTimeout(resolve, 25))
    flush()

    expect(compose().message()).toBe("")

    // A genuinely new distinct draft from another device in the same scope
    // must still hydrate after the cleared draft was suppressed.
    server = {
      isPending: false,
      data: { prompt: "brand new draft from desktop", updatedAt: 3000 },
    }
    queryClient.setQueryData(
      ["agentDraft", 0, "user-a", "main", "", "user-a"],
      {
        agentID: "main",
        kgID: "",
        prompt: "brand new draft from desktop",
        updatedAt: 3000,
      }
    )
    await waitFor(() =>
      expect(compose().message()).toBe("brand new draft from desktop")
    )
  })

  it("still suppresses stale rehydration when the feature flag resolves after a hydrated draft was cleared", async () => {
    // Flag is not resolved yet when the user clears the hydrated draft.
    localStorage.setItem(
      'ditto:composer-draft:v1:[0,"user-a","main",""]',
      JSON.stringify({ prompt: "cleared before flag loaded", updatedAt: 1000 })
    )
    server = {
      isPending: false,
      data: { prompt: "cleared before flag loaded", updatedAt: 1000 },
    }

    const { compose } = mountComposer()
    await waitFor(() =>
      expect(compose().message()).toBe("cleared before flag loaded")
    )

    compose().setMessage("")
    flush()
    expect(compose().message()).toBe("")

    // Features resolve ON afterwards, then local mirror is evicted and a stale
    // server draft arrives.
    queryClient.setQueryData(featuresQueryKey("user-a"), {
      features: { [FLAG_COMPOSER_FINISHED_STREAM_DRAFT_GUARD]: true },
    })
    localStorage.clear()
    server = {
      isPending: false,
      data: { prompt: "cleared before flag loaded", updatedAt: 2000 },
    }
    queryClient.setQueryData(
      ["agentDraft", 0, "user-a", "main", "", "user-a"],
      {
        agentID: "main",
        kgID: "",
        prompt: "cleared before flag loaded",
        updatedAt: 2000,
      }
    )
    await new Promise((resolve) => setTimeout(resolve, 25))
    flush()

    expect(compose().message()).toBe("")
  })

  it("keeps the cleared-prompt marker across a matching stale hydration that arrived before the flag resolved", async () => {
    localStorage.setItem(
      'ditto:composer-draft:v1:[0,"user-a","main",""]',
      JSON.stringify({ prompt: "cleared before flag loaded", updatedAt: 1000 })
    )
    server = {
      isPending: false,
      data: { prompt: "cleared before flag loaded", updatedAt: 1000 },
    }

    const { compose } = mountComposer()
    await waitFor(() =>
      expect(compose().message()).toBe("cleared before flag loaded")
    )

    // Clear while the feature flag is still pending.
    compose().setMessage("")
    flush()
    expect(compose().message()).toBe("")

    // A matching stale copy arrives while the flag is still pending; this must
    // preserve the cleared-prompt marker rather than erasing it.
    localStorage.clear()
    server = {
      isPending: false,
      data: { prompt: "cleared before flag loaded", updatedAt: 2000 },
    }
    queryClient.setQueryData(
      ["agentDraft", 0, "user-a", "main", "", "user-a"],
      {
        agentID: "main",
        kgID: "",
        prompt: "cleared before flag loaded",
        updatedAt: 2000,
      }
    )
    await waitFor(() =>
      expect(compose().message()).toBe("cleared before flag loaded")
    )

    // Server clears the draft via hydration (without calling setMessage("")),
    // then the flag resolves ON and another stale copy arrives: the preserved
    // marker must still suppress rehydration.
    server = {
      isPending: false,
      data: { prompt: "", updatedAt: 2500 },
    }
    queryClient.setQueryData(
      ["agentDraft", 0, "user-a", "main", "", "user-a"],
      {
        agentID: "main",
        kgID: "",
        prompt: "",
        updatedAt: 2500,
      }
    )
    await waitFor(() => expect(compose().message()).toBe(""))

    queryClient.setQueryData(featuresQueryKey("user-a"), {
      features: { [FLAG_COMPOSER_FINISHED_STREAM_DRAFT_GUARD]: true },
    })
    localStorage.clear()
    server = {
      isPending: false,
      data: { prompt: "cleared before flag loaded", updatedAt: 3000 },
    }
    queryClient.setQueryData(
      ["agentDraft", 0, "user-a", "main", "", "user-a"],
      {
        agentID: "main",
        kgID: "",
        prompt: "cleared before flag loaded",
        updatedAt: 3000,
      }
    )
    await new Promise((resolve) => setTimeout(resolve, 25))
    flush()
    expect(compose().message()).toBe("")
  })

  it("leaves composer_finished_stream_draft_guard off by default", async () => {
    localStorage.setItem(
      'ditto:composer-draft:v1:[0,"user-a","main",""]',
      JSON.stringify({ prompt: "hydrated draft default off", updatedAt: 1000 })
    )
    server = {
      isPending: false,
      data: { prompt: "hydrated draft default off", updatedAt: 1000 },
    }
    const { compose } = mountComposer()
    await waitFor(() =>
      expect(compose().message()).toBe("hydrated draft default off")
    )
    compose().setMessage("")
    flush()
    expect(compose().message()).toBe("")

    // With the flag off by default, losing the local mirror and receiving a
    // late server draft still reproduces the legacy rehydration path.
    localStorage.clear()
    server = {
      isPending: false,
      data: { prompt: "hydrated draft default off", updatedAt: 2000 },
    }
    queryClient.setQueryData(
      ["agentDraft", 0, "user-a", "main", "", "user-a"],
      {
        agentID: "main",
        kgID: "",
        prompt: "hydrated draft default off",
        updatedAt: 2000,
      }
    )
    await waitFor(() =>
      expect(compose().message()).toBe("hydrated draft default off")
    )
  })
})
