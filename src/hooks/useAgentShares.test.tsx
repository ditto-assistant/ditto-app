/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import { createSignal, flush, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  confirmOwnThread,
  finishSharedAgentsLoading,
  forgetOwnThreads,
  getSharedAgentForThread,
  isSharedAgentsLoading,
  isSharedOwnerPending,
  setSharedAgentsRegistry,
  SHARED_AGENTS_WAIT_MS,
  waitForSharedOwner,
} from "@/api/agentShares"
import { SharedAgentAccountNotice } from "@/components/agents/OwnerAccountNotice"
import {
  getNotificationIds,
  removeNotification,
} from "@/components/notifications/notificationList"
import { activeBotFor } from "@/components/shell/activeBot"
import { chatHeaderTitle } from "@/components/shell/chatHeaderTitle"
import { DittoBackendError } from "@/types/errors"
import { SharedAgentsSync, useSharedAgentsWithMe } from "./useAgentShares"
import {
  mainSurface,
  requestMainAgent,
  requestNewChat,
  requestSettings,
} from "./useHomeScreen"
import { clearPendingAgentThread } from "./usePendingAgentThread"
import { ThreadProvider, useThreads } from "./useThreads"

const mocks = vi.hoisted(() => ({
  kgID: "",
  user: () => ({ uid: "guest" }) as { uid: string } | null,
  flag: () => true as boolean,
  flagsWaiting: () => false as boolean,
  version: () => 0 as number,
  fetch: vi.fn<(url: string) => Promise<unknown>>(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.user(),
    accountScopedStateVersion: mocks.version,
  }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.flag(),
  useFeaturesAnswer: () => () => (mocks.flagsWaiting() ? "waiting" : "current"),
  useFeatures: () => ({}),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.kgID,
  useActiveGraphState: () => () => ({ ready: true, kgID: mocks.kgID }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: vi.fn() }),
}))
vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => ({ currentUser: { uid: "guest" } }),
}))
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://preview-api.example",
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (url: unknown) =>
    mocks.fetch(String(typeof url === "function" ? url("guest") : url)),
}))

const agent = (ownerAccountAnswers = true) => ({
  id: "shared-agent",
  ownerUid: "owner",
  name: "Trip planner",
  mainThreadId: "shared-thread",
  shareId: "share",
  ownerAccountAnswers,
})
let refs = 0
const refusal = (status: number) =>
  new DittoBackendError({ status, message: "no", ref: `req-${++refs}` })

const directory = (url: string): Promise<unknown> => {
  const item = /\/items\/([^/?]+)/.exec(url)?.[1]
  if (item)
    return own.has(item)
      ? Promise.resolve({
          item: {
            id: item,
            type: "chat",
            title: "Mine",
            status: "active",
            pinned: false,
            metadata: null,
            createdAt: "2026-07-03T00:00:00.000Z",
            updatedAt: "2026-07-03T00:00:00.000Z",
          },
          agents: [],
        })
      : Promise.reject(refusal(404))
  if (url.includes("/counts"))
    return Promise.resolve({
      total: 0,
      pinnedTotal: 0,
      unreadTotal: 0,
      unreadMessages: 0,
      agentsTotal: 0,
      providers: [],
    })
  return Promise.resolve({
    items: [],
    nextCursor: "",
    agents: [],
    agentsTotal: 0,
    agentNextCursor: "",
    total: 0,
    unreadMessages: 0,
    pinned: {
      items: [],
      nextCursor: "",
      total: 0,
      returned: 0,
      hasMore: false,
    },
    warnings: [],
  })
}
const isList = (url: string) => url.includes("shared-with-me")
/** Chats in this account's own directory. */
let own = new Set<string>()
const lookups = () =>
  mocks.fetch.mock.calls.filter(([url]) => url.includes("/items/")).length

const answerList = (list: () => Promise<unknown>) =>
  mocks.fetch.mockImplementation((url) =>
    isList(url) ? list() : directory(url)
  )

let client: QueryClient
let threads: ReturnType<typeof useThreads>
const tick = async (ms = 0) => {
  await vi.advanceTimersByTimeAsync(ms)
  flush()
}

/** The signed-in app on a phone: no sidebar is mounted. */
function mountApp(open: string) {
  const Probe = () => {
    threads = useThreads()
    return <SharedAgentAccountNotice />
  }
  render(() => (
    <QueryClientProvider client={client}>
      <SharedAgentsSync />
      <ThreadProvider>
        <Probe />
      </ThreadProvider>
    </QueryClientProvider>
  ))
  threads.setActiveThreadId(open)
  flush()
  return () => threads.activeThreadId()
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  own = new Set()
  mocks.kgID = ""
  mocks.user = () => ({ uid: "guest" })
  mocks.flag = () => true
  mocks.flagsWaiting = () => false
  mocks.version = () => 0
  mocks.fetch.mockReset()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
})
afterEach(() => {
  cleanup()
  client.clear()
  setSharedAgentsRegistry([])
  finishSharedAgentsLoading()
  forgetOwnThreads()
  requestMainAgent()
  clearPendingAgentThread()
  for (const id of getNotificationIds()) removeNotification(id)
  flush()
  vi.useRealTimers()
})

const notice = (id = "shared-thread") => `err:chat-unreadable-${id}`
/** The list answers when the test says so. */
function slowList() {
  const list = Promise.withResolvers<unknown>()
  answerList(() => list.promise)
  return list
}

describe("a personal chat while the shared list is on its way", () => {
  it("opens an ordinary chat without waiting", async () => {
    own.add("my-thread")
    slowList()
    const active = mountApp("my-thread")
    await tick(50)
    expect(isSharedAgentsLoading()).toBe(true)
    expect(isSharedOwnerPending("my-thread")).toBe(false)
    expect(threads.sessions().some((row) => row.id === "my-thread")).toBe(true)
    await tick(SHARED_AGENTS_WAIT_MS + 1_000)
    expect(active()).toBe("my-thread")
  })

  it("releases a request that already waits once the chat is known", async () => {
    slowList()
    mountApp("main")
    await tick(50)
    const done = vi.fn()
    void waitForSharedOwner("my-thread").then(done)
    await tick(500)
    expect(done).not.toHaveBeenCalled()
    own.add("my-thread")
    threads.setActiveThreadId("my-thread")
    flush()
    await tick(50)
    expect(done).toHaveBeenCalled()
  })

  it.each([200, 5_000])(
    "stays on a shared chat and opens it when the list arrives after %i ms",
    async (ms) => {
      const list = slowList()
      const active = mountApp("shared-thread")
      for (let at = 0; at < ms; at += 100) {
        await tick(100)
        expect(active()).toBe("shared-thread")
      }
      expect(isSharedOwnerPending("shared-thread")).toBe(true)
      list.resolve({ agents: [agent()] })
      await tick(50)
      await tick(50)
      expect(active()).toBe("shared-thread")
      expect(isSharedOwnerPending("shared-thread")).toBe(false)
      expect(screen.queryByRole("note")).not.toBeNull()
      expect(getNotificationIds()).not.toContain(notice())
      await tick(SHARED_AGENTS_WAIT_MS)
      expect(active()).toBe("shared-thread")
    }
  )

  it("waits for the feature flags too", async () => {
    const [pending, setPending] = createSignal(true)
    mocks.flagsWaiting = pending
    mocks.flag = () => !pending()
    answerList(async () => ({ agents: [agent()] }))
    const active = mountApp("shared-thread")
    await tick(500)
    expect(active()).toBe("shared-thread")
    setPending(false)
    flush()
    await tick(50)
    await tick(50)
    expect(active()).toBe("shared-thread")
    expect(getSharedAgentForThread("shared-thread")).toBeDefined()
  })

  it("opens Main with the notice when the list fails", async () => {
    const list = slowList()
    const active = mountApp("shared-thread")
    await tick(1_000)
    expect(active()).toBe("shared-thread")
    list.reject(refusal(503))
    await tick(50)
    await tick(50)
    expect(active()).toBeNull()
    expect(getNotificationIds()).toContain(notice())
  })

  it("opens Main after ten seconds, and a later list moves nobody", async () => {
    const list = slowList()
    const active = mountApp("shared-thread")
    await tick(SHARED_AGENTS_WAIT_MS - 200)
    expect(active()).toBe("shared-thread")
    await tick(400)
    expect(active()).toBeNull()
    expect(getNotificationIds()).toContain(notice())
    list.resolve({ agents: [agent()] })
    await tick(50)
    await tick(1_000)
    expect(getSharedAgentForThread("shared-thread")).toBeDefined()
    expect(active()).toBeNull()
  })

  it.each([
    [
      "a new chat",
      () => {
        threads.setActiveThreadId(null)
        requestNewChat()
      },
      null,
      "new-chat",
    ],
    [
      "another chat",
      () => threads.setActiveThreadId("my-thread"),
      "my-thread",
      "chat",
    ],
  ] as const)(
    "moves nobody who went to %s, whatever the list says",
    async (_, go, thread, surface) => {
      for (const answer of [{ agents: [agent()] }, { agents: [] }]) {
        own.add("my-thread")
        const list = slowList()
        const active = mountApp("shared-thread")
        await tick(500)
        go()
        flush()
        list.resolve(answer)
        await tick(50)
        await tick(SHARED_AGENTS_WAIT_MS)
        expect(active()).toBe(thread)
        expect(mainSurface()).toBe(surface)
        expect(getNotificationIds()).not.toContain(notice())
        cleanup()
        client.clear()
        requestMainAgent()
        flush()
      }
    }
  )

  it("leaves Settings open when the list arrives", async () => {
    for (const answer of [{ agents: [agent()] }, { agents: [] }]) {
      const list = slowList()
      mountApp("shared-thread")
      await tick(500)
      requestSettings()
      flush()
      list.resolve(answer)
      await tick(50)
      await tick(SHARED_AGENTS_WAIT_MS)
      expect(mainSurface()).toBe("settings")
      cleanup()
      client.clear()
      requestMainAgent()
      flush()
    }
  })

  it("asks at once in a shared Space", async () => {
    mocks.kgID = "space-1"
    slowList()
    const active = mountApp("other-thread")
    await tick(50)
    await tick(50)
    expect(lookups()).toBeGreaterThan(0)
    expect(active()).toBeNull()
  })

  it.each([
    ["signing out", null],
    ["switching accounts", { uid: "somebody-else" }],
  ])("drops the open question on %s", async (_, next) => {
    const [user, setUser] = createSignal<{ uid: string } | null>({
      uid: "guest",
    })
    const [version, setVersion] = createSignal(0)
    mocks.user = user
    mocks.version = version
    const first = Promise.withResolvers<unknown>()
    const second = Promise.withResolvers<unknown>()
    answerList(() => (user()?.uid === "guest" ? first.promise : second.promise))
    const active = mountApp("shared-thread")
    await tick(SHARED_AGENTS_WAIT_MS - 1_000)
    setUser(next)
    setVersion(1)
    flush()
    await tick(50)
    expect(active()).toBeNull()
    expect(isSharedAgentsLoading()).toBe(!!next)
    first.resolve({ agents: [agent()] })
    // The first account's clock does not end the second one's wait.
    await tick(2_000)
    expect(isSharedAgentsLoading()).toBe(!!next)
    second.resolve({ agents: [agent()] })
    await tick(50)
    await tick(1_000)
    expect(active()).toBeNull()
    expect(isSharedAgentsLoading()).toBe(false)
    expect(getNotificationIds()).not.toContain(notice())
  })
})

describe("SharedAgentsSync", () => {
  it("shows the note for a saved list from before the field", async () => {
    slowList()
    const { ownerAccountAnswers: _, ...saved } = agent()
    client.setQueryData(["sharedAgentsWithMe", "guest", "guest"], {
      agents: [saved],
    })
    mountApp("shared-thread")
    await tick(50)
    expect(screen.queryByRole("note")).not.toBeNull()
  })

  it("holds nothing while offline, and waits once it is online", async () => {
    onlineManager.setOnline(false)
    try {
      slowList()
      mountApp("other-thread")
      await tick(50)
      expect(isSharedOwnerPending("other-thread")).toBe(false)
      onlineManager.setOnline(true)
      await tick(50)
      expect(isSharedOwnerPending("unknown-thread")).toBe(true)
    } finally {
      onlineManager.setOnline(true)
    }
  })

  it("waits again when the feature is switched off and on, but not after giving up", async () => {
    const [on, setOn] = createSignal(true)
    mocks.flag = on
    slowList()
    mountApp("main")
    await tick(50)
    expect(isSharedAgentsLoading()).toBe(true)
    setOn(false)
    flush()
    expect(isSharedAgentsLoading()).toBe(false)
    setOn(true)
    flush()
    await tick(50)
    expect(isSharedAgentsLoading()).toBe(true)
    await tick(SHARED_AGENTS_WAIT_MS)
    expect(isSharedAgentsLoading()).toBe(false)
    await tick(SHARED_AGENTS_WAIT_MS * 3)
    expect(isSharedAgentsLoading()).toBe(false)
  })

  it("asks again every minute, so an open chat learns of a change", async () => {
    let answers = false
    answerList(async () => ({ agents: [agent(answers)] }))
    mountApp("shared-thread")
    await tick(50)
    const answer = () =>
      getSharedAgentForThread("shared-thread")?.ownerAccountAnswers
    expect(answer()).toBe(false)
    answers = true
    await tick(61_000)
    await tick()
    expect(answer()).toBe(true)
  })

  it("keeps a chat this account's own when a list from before says otherwise", async () => {
    const answers: PromiseWithResolvers<unknown>[] = []
    answerList(() => {
      const next = Promise.withResolvers<unknown>()
      answers.push(next)
      return next.promise
    })
    mountApp("main")
    await tick(50)
    const isShared = () => !!getSharedAgentForThread("shared-thread")
    answers[0].resolve({ agents: [agent()] })
    await tick(50)
    expect(isShared()).toBe(true)

    // The next list is asked for, then the chat turns up as this account's own.
    await tick(61_000)
    expect(answers).toHaveLength(2)
    confirmOwnThread("shared-thread")
    flush()
    expect(isShared()).toBe(false)
    answers[1].resolve({ agents: [agent(false)] })
    await tick(50)
    expect(isShared()).toBe(false)

    // A list asked for after that decides again.
    await tick(61_000)
    expect(answers).toHaveLength(3)
    expect(isShared()).toBe(false)
    answers[2].resolve({ agents: [agent()] })
    await tick(50)
    expect(isShared()).toBe(true)
  })

  it("empties the list on 403", async () => {
    let refused = false
    answerList(async () => {
      if (refused) throw refusal(403)
      return { agents: [agent()] }
    })
    mountApp("main")
    await tick(50)
    expect(getSharedAgentForThread("shared-thread")).toBeDefined()
    refused = true
    await tick(61_000)
    await tick()
    expect(getSharedAgentForThread("shared-thread")).toBeUndefined()
  })

  it("keeps the chat and the note through a 401, and asks again", async () => {
    let answer: "ok" | "401" = "ok"
    let asked = 0
    answerList(async () => {
      asked += 1
      if (answer === "401") throw refusal(401)
      return { agents: [agent()] }
    })
    const active = mountApp("shared-thread")
    await tick(50)
    await tick(50)
    const steady = async (ms: number) => {
      for (let at = 0; at < ms; at += 1_000) {
        await tick(1_000)
        expect(active()).toBe("shared-thread")
        expect(screen.queryByRole("note")).not.toBeNull()
      }
    }
    answer = "401"
    await steady(61_000)
    const failed = asked
    expect(failed).toBeGreaterThan(1)
    answer = "ok"
    await steady(20_000)
    expect(asked).toBeGreaterThan(failed)
    const good = asked
    await steady(61_000)
    expect(asked).toBeGreaterThan(good)
  })

  it.each([
    ["signing out", null],
    ["switching accounts", { uid: "somebody-else" }],
  ])("empties the list at once on %s, also after a 401", async (_, next) => {
    const [user, setUser] = createSignal<{ uid: string } | null>({
      uid: "guest",
    })
    mocks.user = user
    let refused = false
    answerList(async () => {
      if (user()?.uid !== "guest") return new Promise(() => {})
      if (refused) throw refusal(401)
      return { agents: [agent()] }
    })
    mountApp("shared-thread")
    await tick(50)
    refused = true
    await tick(61_000)
    expect(getSharedAgentForThread("shared-thread")).toBeDefined()
    setUser(next)
    flush()
    expect(getSharedAgentForThread("shared-thread")).toBeUndefined()
    expect(screen.queryByRole("note")).toBeNull()
  })

  it("names a linked shared chat, until it is no longer shared", async () => {
    let shared = true
    answerList(async () => ({ agents: shared ? [agent()] : [] }))
    mountApp("shared-thread")
    await tick(50)
    await tick(50)
    const header = () =>
      chatHeaderTitle(
        "shared-thread",
        threads.sessions(),
        threads.sidebarAgents(),
        ""
      )
    const bot = () =>
      activeBotFor("shared-thread", threads.sessions(), threads.sidebarAgents())
    expect(header()).toBe("Trip planner")
    expect(bot()?.name).toBe("Trip planner")
    shared = false
    await tick(61_000)
    await tick()
    expect(header()).toBe("Chat")
    expect(bot()).toBeUndefined()
  })

  it("keeps the list through a server error", async () => {
    let down = false
    answerList(async () => {
      if (down) throw refusal(503)
      return { agents: [agent()] }
    })
    mountApp("main")
    await tick(50)
    down = true
    await tick(61_000)
    await tick()
    expect(getSharedAgentForThread("shared-thread")).toBeDefined()
  })

  it("keeps the registry when a sidebar that reads the list unmounts", async () => {
    answerList(async () => ({ agents: [agent()] }))
    const [open, setOpen] = createSignal(true)
    const Sidebar = () => {
      useSharedAgentsWithMe()
      return null
    }
    render(() => (
      <QueryClientProvider client={client}>
        <SharedAgentsSync />
        <Show when={open()}>
          <Sidebar />
        </Show>
      </QueryClientProvider>
    ))
    await tick(50)
    setOpen(false)
    flush()
    await tick(50)
    expect(getSharedAgentForThread("shared-thread")).toBeDefined()
  })
})
