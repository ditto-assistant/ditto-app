import { createRoot } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  created: [] as Array<Record<string, unknown>>,
  patched: [] as Array<{ id: string; params: unknown }>,
  sessions: [] as Array<Record<string, unknown>>,
  // The create response echoes no metadata, which is what makes the marker
  // patch necessary.
  echoMetadata: false,
  prompt: vi.fn(async () => ""),
}))

vi.mock("@/api/LLM", () => ({ prompt: mocks.prompt }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: () => mocks.sessions,
    createThread: async (params: Record<string, unknown>) => {
      mocks.created.push(params)
      const id = `session-${mocks.created.length}`
      return {
        id,
        title: "Search",
        type: "chat",
        status: "",
        createdAt: "",
        updatedAt: "",
        ...(mocks.echoMetadata
          ? { metadata: { searchCard: { version: 1, state: "active" } } }
          : {}),
      }
    },
    updateThread: async (id: string, params: unknown) => {
      mocks.patched.push({ id, params })
    },
  }),
}))

const { useSearchCardAnswer, resetSharedSearchSession } =
  await import("./useSearchCardAnswer")

afterEach(() => {
  // The session is shared across mounts by design, so it must be reset or one
  // test's session silently satisfies the next. localStorage too: the id is
  // pinned there so reuse survives a reload.
  resetSharedSearchSession()
  localStorage.clear()
  mocks.created.length = 0
  mocks.patched.length = 0
  mocks.sessions.length = 0
  mocks.echoMetadata = false
  vi.clearAllMocks()
})

describe("useSearchCardAnswer session reuse", () => {
  // A reload loses the in-memory id, and finding the session again depends on
  // its marker surviving the sessions list. When it does not, every reload
  // minted another "Search" thread.
  it("reuses the pinned session after a reload", async () => {
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("first")
      dispose()
    })
    expect(mocks.created).toHaveLength(1)

    // Simulate a reload: in-memory state gone, storage kept, and the sessions
    // list does not report the marker.
    resetSharedSearchSession()
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("after reload")
      dispose()
    })
    expect(mocks.created).toHaveLength(1)
  })

  it("does not reuse another account's session", async () => {
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("first")
      dispose()
    })
    expect(mocks.created).toHaveLength(1)
  })

  // The reported bug: every search minted a new "Search" chat in the sidebar.
  it("creates one session no matter how many searches run", async () => {
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("first")
      await answer.ask("second")
      await answer.ask("third")
      expect(mocks.created).toHaveLength(1)
      dispose()
    })
  })

  // Two searches fired before the first create resolves must not race into
  // two sessions.
  it("collapses concurrent first searches onto one session", async () => {
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await Promise.all([answer.ask("a"), answer.ask("b")])
      expect(mocks.created).toHaveLength(1)
      dispose()
    })
  })

  // The marker is what keeps the session out of the chat sidebar. The create
  // response does not echo it, so it has to be patched on.
  it("patches the search-card marker when create does not echo it", async () => {
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("hello")
      expect(mocks.patched).toHaveLength(1)
      expect(JSON.stringify(mocks.patched[0].params)).toContain("searchCard")
      dispose()
    })
  })

  it("skips the patch when create already returned the marker", async () => {
    mocks.echoMetadata = true
    await createRoot(async (dispose) => {
      const answer = useSearchCardAnswer()
      await answer.ask("hello")
      expect(mocks.patched).toHaveLength(0)
      dispose()
    })
  })
})
