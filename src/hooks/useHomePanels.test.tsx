import type { User } from "firebase/auth"
import { createSignal, flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { requestHomePanels } from "@/api/homePanels"
import type { HomePlan, HomeSource } from "@/lib/homePanels"
import { writeHomeSession } from "@/lib/homeSession"
import { useHomePanels } from "./useHomePanels"

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  homeData: vi.fn(),
  backend: "https://api.test",
  putTurn: vi.fn(),
  getSession: vi.fn(),
  memories: vi.fn(),
}))
vi.mock(import("@/api/homeChatSession"), async (importOriginal) => ({
  ...(await importOriginal()),
  putHomeChatTurn: (...args: unknown[]) => mocks.putTurn(...args),
  getHomeChatSession: (...args: unknown[]) => mocks.getSession(...args),
}))
vi.mock(import("@/api/homeMemorySearch"), async (importOriginal) => ({
  ...(await importOriginal()),
  searchHomeMemories: (...args: unknown[]) => mocks.memories(...args),
}))
vi.mock("@/firebaseConfig", () => ({ getAPIBaseURL: () => mocks.backend }))
vi.mock(import("@/api/homeData"), async (importOriginal) => ({
  ...(await importOriginal()),
  requestHomeData: (...args: unknown[]) => mocks.homeData(...args),
}))
vi.mock("@/api/documentAssistant", () => ({
  requestDocumentAssistant: (input: { systemPrompt: string }) =>
    input.systemPrompt.startsWith("HOME_DATA_REQUESTS_V1")
      ? Promise.resolve(
          JSON.stringify({
            version: 1,
            focus: "sources",
            context: "provided",
            reads: [],
          })
        )
      : mocks.request(input),
}))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string) => text,
}))

const source = (): HomeSource => ({
  id: "chat-1",
  title: "Launch",
  kind: "conversation",
  excerpt: "Waiting for approval",
  status: "attention",
})
const plan = (): HomePlan => ({
  message: "Here is the launch context.",
  filter: null,
  panels: [
    {
      id: "launch",
      title: "Launch",
      layout: "brief",
      sourceIds: ["chat-1"],
      body: "Waiting for approval.",
    },
  ],
})
const result = (value = plan()) => ({ ...value, datasets: [], requests: [] })
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
let client: QueryClient
beforeEach(() => {
  // The hook now keeps its conversation on the device; never leak it between tests.
  localStorage.clear()
  vi.clearAllMocks()
  mocks.backend = "https://api.test"
  mocks.putTurn.mockResolvedValue({})
  mocks.getSession.mockResolvedValue(null)
  client = new QueryClient()
})
afterEach(() => {
  cleanup()
  client.clear()
})

function mount(uid = "user-a") {
  const [scopeKey, setScope] = createSignal("graph-a")
  const [user, setUser] = createSignal<User | null>({ uid } as User)
  const [sources, setSources] = createSignal([source()])
  const [graphId, setGraph] = createSignal("graph-a")
  const [timezone, setTimezone] = createSignal("UTC")
  let hook!: ReturnType<typeof useHomePanels>
  const Harness = () => {
    hook = useHomePanels({ scopeKey, user, sources, graphId, timezone })
    return (
      <div>
        {hook.busy() ? "Working" : "Idle"}
        {hook.result()?.message}
        {hook.error()}
      </div>
    )
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>
  ))
  return {
    hook: () => hook,
    setScope,
    setUser,
    setSources,
    setGraph,
    setTimezone,
    view,
    user,
  }
}

it("uses the captured principal and bounded follow-up context without writing sources", async () => {
  const aliasedPlan = {
    ...plan(),
    panels: [{ ...plan().panels[0], sourceIds: ["source_1"] }],
  }
  mocks.request.mockResolvedValue(JSON.stringify(aliasedPlan))
  const h = mount()
  const original = source()
  await h.hook().submit("Show the launch")
  await waitFor(() => expect(h.hook().result()).toEqual(result()))
  await h.hook().submit("Make it shorter")
  const input = mocks.request.mock.calls[1][0]
  const prompt = JSON.parse(input.prompt)
  expect(input.user).toBe(h.user())
  expect(input.systemPrompt).toContain("HOME_PANELS_PROTOCOL_V1")
  expect(prompt.sources).toEqual([{ ...original, id: "source_1" }])
  expect(prompt.previousPlan).toEqual(aliasedPlan)
  expect(
    prompt.conversation.map((message: { role: string }) => message.role)
  ).toEqual(["user", "assistant"])
  expect(h.hook().messages()).toHaveLength(4)
})

it("shows busy immediately and rejects two submissions in the same tick", async () => {
  const pending = deferred<string>()
  mocks.request.mockReturnValue(pending.promise)
  const h = mount()
  const first = h.hook().submit("Show launch")
  expect(h.view.container.textContent).toContain("Working")
  await expect(h.hook().submit("Show another")).resolves.toBeNull()
  await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1))
  const mutations = client.getMutationCache().getAll()
  expect(mutations).toHaveLength(1)
  expect(mutations[0].options.retry).toBe(false)
  expect(mutations[0].options.gcTime).toBe(0)
  pending.resolve(JSON.stringify(plan()))
  await first
  await waitFor(() =>
    expect(client.getMutationCache().getAll()).toHaveLength(0)
  )
})

it.each(["scope", "account", "graph", "timezone"])(
  "aborts and rejects a late response after %s changes",
  async (change) => {
    const pending = deferred<string>()
    mocks.request.mockReturnValue(pending.promise)
    const h = mount()
    const task = h.hook().submit("Show launch")
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1))
    const signal = mocks.request.mock.calls[0][0].signal as AbortSignal
    if (change === "scope") h.setScope("graph-b")
    if (change === "account") h.setUser({ uid: "user-b" } as User)
    if (change === "graph") h.setGraph("another-graph")
    if (change === "timezone") h.setTimezone("America/Toronto")
    flush()
    expect(signal.aborted).toBe(true)
    pending.resolve(JSON.stringify(plan()))
    await expect(task).resolves.toBeNull()
    expect(h.hook().result()).toBeNull()
    expect(h.hook().messages()).toEqual([])
    expect(h.hook().error()).toBeNull()
  }
)

it("does not resurrect account A output after A to B to A", async () => {
  const pending = deferred<string>()
  mocks.request.mockReturnValue(pending.promise)
  const h = mount()
  const task = h.hook().submit("Show launch")
  await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1))
  h.setUser({ uid: "user-b" } as User)
  flush()
  h.setUser({ uid: "user-a" } as User)
  flush()
  pending.resolve(JSON.stringify(plan()))
  await expect(task).resolves.toBeNull()
  expect(h.hook().result()).toBeNull()
})

it("rejects a late result when the nonreactive backend selection changes", async () => {
  const pending = deferred<string>()
  mocks.request.mockReturnValue(pending.promise)
  const h = mount()
  const task = h.hook().submit("Show launch")
  await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1))
  mocks.backend = "https://other.test"
  pending.resolve(JSON.stringify(plan()))
  await expect(task).resolves.toBeNull()
  expect(h.hook().result()).toBeNull()
  expect(h.hook().busy()).toBe(false)
})

it("stop preserves the accepted view and a new request wins over the cancelled one", async () => {
  mocks.request.mockResolvedValueOnce(JSON.stringify(plan()))
  const h = mount()
  await h.hook().submit("Show launch")
  const old = deferred<string>()
  const next = deferred<string>()
  mocks.request
    .mockReturnValueOnce(old.promise)
    .mockReturnValueOnce(next.promise)
  const cancelled = h.hook().submit("Make it longer")
  await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2))
  h.hook().stop()
  flush()
  expect(h.hook().result()).toEqual(result())
  expect(h.hook().busy()).toBe(false)
  const current = h.hook().submit("Make it shorter")
  await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(3))
  const revised = { ...plan(), message: "Shorter context." }
  next.resolve(JSON.stringify(revised))
  old.resolve(JSON.stringify({ ...plan(), message: "Old request." }))
  await Promise.all([cancelled, current])
  await waitFor(() => expect(h.hook().result()).toEqual(result(revised)))
  expect(
    h
      .hook()
      .messages()
      .some((message) => message.content === "Make it longer")
  ).toBe(false)
})

it("never publishes partial or invalid responses after one bounded repair", async () => {
  mocks.request
    .mockResolvedValueOnce(JSON.stringify(plan()))
    .mockResolvedValueOnce('{"message":')
    .mockResolvedValueOnce('{"message":')
  const h = mount()
  await h.hook().submit("Show launch")
  await h.hook().submit("Change it")
  await waitFor(() => expect(h.hook().error()).toBeTruthy())
  expect(h.hook().result()).toEqual(result())
  expect(h.hook().messages()).toHaveLength(2)
  expect(mocks.request).toHaveBeenCalledTimes(3)
})

it("keeps request evidence fixed if the caller's source array changes in flight", async () => {
  const pending = deferred<string>()
  mocks.request.mockReturnValueOnce(pending.promise)
  const sources = [source()]
  const task = requestHomePanels({
    user: { uid: "user-a" } as User,
    sources,
    previousPlan: null,
    messages: [],
    instruction: "Show launch",
    signal: new AbortController().signal,
  })
  sources[0].id = "another-chat"
  pending.resolve(JSON.stringify(plan()))
  await expect(task).resolves.toEqual(result())
})

it("does not send without a principal or expose a stale error after sign-out", async () => {
  const pending = deferred<string>()
  mocks.request.mockReturnValueOnce(pending.promise)
  const h = mount()
  const task = h.hook().submit("Show launch")
  await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1))
  h.setUser(null)
  flush()
  pending.reject(new Error("private provider detail"))
  await expect(task).resolves.toBeNull()
  expect(h.hook().error()).toBeNull()
  await expect(h.hook().submit("Try again")).resolves.toBeNull()
  expect(mocks.request).toHaveBeenCalledTimes(1)
})

it("reset clears local context and disposal prevents late publication", async () => {
  mocks.request.mockResolvedValueOnce(JSON.stringify(plan()))
  const h = mount()
  await h.hook().submit("Show launch")
  h.hook().reset()
  flush()
  expect(h.hook().result()).toBeNull()
  expect(h.hook().messages()).toEqual([])
  const pending = deferred<string>()
  mocks.request.mockReturnValueOnce(pending.promise)
  const task = h.hook().submit("Show again")
  await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2))
  const signal = mocks.request.mock.calls[1][0].signal as AbortSignal
  h.view.unmount()
  expect(signal.aborted).toBe(true)
  pending.resolve(JSON.stringify(plan()))
  await expect(task).resolves.toBeNull()
  await expect(h.hook().submit("After unmount")).resolves.toBeNull()
})

it("bounds retained conversation and permits an honest empty-snapshot response", async () => {
  mocks.request.mockResolvedValue(JSON.stringify(plan()))
  const h = mount()
  for (let index = 0; index < 6; index += 1)
    await h.hook().submit(`Refine that request ${index}`)
  expect(h.hook().messages()).toHaveLength(8)
  expect(
    JSON.parse(mocks.request.mock.calls.at(-1)![0].prompt).conversation
  ).toHaveLength(8)
  h.setSources([])
  flush()
  const empty = {
    message: "No source context is available.",
    filter: null,
    panels: [],
  }
  mocks.request.mockResolvedValueOnce(JSON.stringify(empty))
  await expect(h.hook().submit("What can you see?")).resolves.toEqual({
    ...empty,
    panels: [expect.objectContaining({ layout: "brief", body: empty.message })],
    datasets: [],
    requests: [],
  })
})

it("keeps the captured request and answer when recent Home items refresh", async () => {
  const pending = deferred<string>()
  mocks.request.mockReturnValue(pending.promise)
  const h = mount()
  const task = h.hook().submit("Show launch")
  await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1))
  const signal = mocks.request.mock.calls[0][0].signal as AbortSignal
  h.setSources([{ ...source(), excerpt: "Background update" }])
  flush()
  expect(signal.aborted).toBe(false)
  pending.resolve(JSON.stringify(plan()))
  expect(await task).not.toBeNull()
  h.setSources([])
  flush()
  expect(h.hook().result()?.message).toBe(plan().message)
})

it("clears progress when stopped and ignores completion from the abandoned request", async () => {
  const pending = deferred<string>()
  mocks.request.mockReturnValueOnce(pending.promise)
  const h = mount()
  const submission = h.hook().submit("Arrange my Home")
  await waitFor(() => expect(h.hook().progress()?.phase).toBe("composing"))
  h.hook().stop()
  flush()
  expect(h.hook().progress()).toBeNull()
  pending.resolve(JSON.stringify(plan()))
  await submission
  flush()
  expect(h.hook().progress()).toBeNull()
  expect(h.hook().result()).toBeNull()
})

const storedKeys = () =>
  Array.from({ length: localStorage.length }, (_, index) =>
    localStorage.key(index)
  ).filter((key): key is string => key !== null)

describe("Home conversation survives a reload (DITTO-2146)", () => {
  it("brings back the question and answer without asking again", async () => {
    mocks.request.mockResolvedValue(JSON.stringify(plan()))
    const first = mount()
    await first.hook().submit("QA usability 1608 ping, reply PONG1608")
    await waitFor(() => expect(first.hook().result()).toEqual(result()))
    first.view.unmount()

    const reloaded = mount()
    expect(reloaded.hook().result()).toEqual(result())
    expect(reloaded.hook().restored()).toBe(true)
    expect(reloaded.hook().interrupted()).toBeNull()
    expect(
      reloaded
        .hook()
        .messages()
        .map((m) => m.content)
    ).toEqual([
      "QA usability 1608 ping, reply PONG1608",
      "Here is the launch context.",
    ])
    expect(reloaded.view.container.textContent).toContain(
      "Here is the launch context."
    )
    expect(mocks.request).toHaveBeenCalledTimes(1)
  })

  it("offers a question a reload interrupted again, and never re-sends it", async () => {
    mocks.request.mockReturnValue(deferred<string>().promise)
    const first = mount()
    void first.hook().submit("Make me a catch-up brief")
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1))
    first.view.unmount()

    const reloaded = mount()
    expect(reloaded.hook().interrupted()).toBe("Make me a catch-up brief")
    expect(reloaded.hook().result()).toBeNull()
    expect(reloaded.hook().busy()).toBe(false)
    expect(reloaded.hook().error()).toContain("didn't finish answering")
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mocks.request).toHaveBeenCalledTimes(1)
  })

  it("keeps the question when the reload itself aborts the request", async () => {
    // The browser cancels in-flight fetches as the page unloads; that reaches
    // the hook as a rejection while the page is still alive.
    const pending = deferred<string>()
    mocks.request.mockReturnValue(pending.promise)
    const first = mount()
    const task = first.hook().submit("Make me a catch-up brief")
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1))
    window.dispatchEvent(new Event("pagehide"))
    pending.reject(
      new DOMException("The user aborted a request.", "AbortError")
    )
    await expect(task).resolves.toBeNull()
    first.view.unmount()

    const reloaded = mount()
    expect(reloaded.hook().interrupted()).toBe("Make me a catch-up brief")
    expect(reloaded.hook().error()).toContain("didn't finish answering")
    expect(mocks.request).toHaveBeenCalledTimes(1)
  })

  it("keeps the question when the unload surfaces as a network error", async () => {
    // Chrome rejects the in-flight fetch with TypeError("Failed to fetch") as
    // the page unloads, sometimes before pagehide. Nothing then runs the
    // deferred clear: model that by removing the page without a cleanup run.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      const pending = deferred<string>()
      mocks.request.mockReturnValue(pending.promise)
      const first = mount()
      const task = first.hook().submit("Make me a catch-up brief")
      await vi.waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1))
      pending.reject(new TypeError("Failed to fetch"))
      await expect(task).resolves.toBeNull()
      // The page is gone before the settle timer: pagehide, then teardown.
      window.dispatchEvent(new Event("pagehide"))
      first.view.unmount()
      window.dispatchEvent(new Event("pageshow"))

      const reloaded = mount()
      expect(reloaded.hook().interrupted()).toBe("Make me a catch-up brief")
      expect(mocks.request).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("forgets a genuinely failed question once the page has stayed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      mocks.request.mockRejectedValue(new TypeError("Failed to fetch"))
      const first = mount()
      await first.hook().submit("Make me a catch-up brief")
      expect(storedKeys()).toHaveLength(1)
      vi.advanceTimersByTime(2_000)
      expect(storedKeys()).toHaveLength(0)
      first.view.unmount()
      const reloaded = mount()
      expect(reloaded.hook().interrupted()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("still fetches a restored answer's evidence after a follow-up fails before it returned", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      const request = {
        id: "calendar",
        kind: "calendar" as const,
        from: "2026-11-08T00:00:00Z",
        to: "2026-11-15T00:00:00Z",
        timezone: "UTC",
      }
      writeHomeSession(
        JSON.stringify(["user-a", "graph-a", "graph-a", "UTC"]),
        {
          backend: mocks.backend,
          messages: [
            { id: "u", role: "user", content: "My week" },
            { id: "a", role: "assistant", content: "Here is your week." },
          ],
          result: {
            ...result(),
            message: "Here is your week.",
            requests: [request],
            datasets: [
              {
                id: "dataset:week",
                requestId: "calendar",
                kind: "calendar",
                status: "unavailable",
                scope: "personal_account",
                scopeKey: "synthetic",
                fetchedAt: "2026-11-08T00:00:00Z",
                from: request.from,
                to: request.to,
                timezone: "UTC",
                request,
                reason: "not_connected",
                action: "connect_calendar",
              } as never,
            ],
          },
          pending: null,
        }
      )
      // The evidence fetch never answers before the follow-up.
      mocks.homeData.mockReturnValue(new Promise(() => {}))
      const first = mount()
      expect(first.hook().restored()).toBe(true)
      expect(mocks.homeData).toHaveBeenCalledTimes(1)
      mocks.request.mockRejectedValue(new Error("model unavailable"))
      await first.hook().submit("Make it shorter")
      vi.advanceTimersByTime(2_000)
      first.view.unmount()

      const second = mount()
      expect(second.hook().result()?.message).toBe("Here is your week.")
      // The recipes survived the failed follow-up's writes.
      expect(mocks.homeData).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("clears a failed question after a back/forward-cache visit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    try {
      mocks.request.mockRejectedValue(new TypeError("Failed to fetch"))
      const first = mount()
      await first.hook().submit("Make me a catch-up brief")
      expect(storedKeys()).toHaveLength(1)
      // Into the back/forward cache and out again before the timer ran.
      window.dispatchEvent(new Event("pagehide"))
      window.dispatchEvent(new Event("pageshow"))
      vi.advanceTimersByTime(2_000)
      expect(storedKeys()).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps the earlier answer when a follow-up is interrupted", async () => {
    mocks.request.mockResolvedValueOnce(JSON.stringify(plan()))
    const first = mount()
    await first.hook().submit("Show launch")
    mocks.request.mockReturnValueOnce(deferred<string>().promise)
    void first.hook().submit("Make it shorter")
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2))
    first.view.unmount()

    const reloaded = mount()
    expect(reloaded.hook().result()).toEqual(result())
    expect(reloaded.hook().interrupted()).toBe("Make it shorter")
  })

  it("forgets the saved Home on Back to Home", async () => {
    mocks.request.mockResolvedValue(JSON.stringify(plan()))
    const first = mount()
    await first.hook().submit("Show launch")
    first.hook().reset()
    first.view.unmount()

    const reloaded = mount()
    expect(reloaded.hook().result()).toBeNull()
    expect(reloaded.hook().restored()).toBe(false)
  })

  it("never shows one account's saved Home to another, and prunes it", async () => {
    mocks.request.mockResolvedValue(JSON.stringify(plan()))
    const alice = mount("user-a")
    await alice.hook().submit("Show launch")
    alice.view.unmount()
    expect(storedKeys().some((key) => key.includes("user-a"))).toBe(true)

    const bob = mount("user-b")
    expect(bob.hook().result()).toBeNull()
    expect(bob.hook().restored()).toBe(false)
    expect(storedKeys().some((key) => key.includes("user-a"))).toBe(false)
  })

  it("does not restore a failed answer as an interrupted one", async () => {
    mocks.request.mockRejectedValue(new Error("model unavailable"))
    const first = mount()
    await first.hook().submit("Show launch")
    await waitFor(() => expect(first.hook().error()).not.toBeNull())
    first.view.unmount()

    const reloaded = mount()
    expect(reloaded.hook().interrupted()).toBeNull()
    expect(reloaded.hook().result()).toBeNull()
    expect(reloaded.hook().error()).toBeNull()
  })
})

describe("Home thread turns (DITTO-2801)", () => {
  // Earlier tests leave persistent and queued implementations behind.
  beforeEach(() => mocks.request.mockReset())

  it("keeps each question and answer as its own turn", async () => {
    mocks.request
      .mockResolvedValueOnce(JSON.stringify(plan()))
      .mockResolvedValueOnce(
        JSON.stringify({ ...plan(), message: "Shorter context." })
      )
    const h = mount()
    await h.hook().submit("Show launch")
    await h.hook().submit("Make it shorter")
    await waitFor(() => expect(h.hook().turns()).toHaveLength(2))
    const [first, second] = h.hook().turns()
    expect(first).toMatchObject({ question: "Show launch", status: "done" })
    expect(first.result?.message).toBe("Here is the launch context.")
    expect(second).toMatchObject({
      question: "Make it shorter",
      status: "done",
    })
    expect(second.result?.message).toBe("Shorter context.")
    // result() is the latest answer, and the follow-up refined the first.
    expect(h.hook().result()?.message).toBe("Shorter context.")
    expect(
      JSON.parse(mocks.request.mock.calls[1][0].prompt).previousPlan.message
    ).toBe("Here is the launch context.")
  })

  it("shows a pending turn while Ditto answers, and marks a stopped one", async () => {
    const pending = deferred<string>()
    mocks.request.mockReturnValueOnce(pending.promise)
    const h = mount()
    const task = h.hook().submit("Arrange my Home")
    flush()
    expect(h.hook().turns()).toEqual([
      expect.objectContaining({
        question: "Arrange my Home",
        status: "pending",
        result: null,
      }),
    ])
    h.hook().stop()
    flush()
    expect(h.hook().turns()[0].status).toBe("stopped")
    pending.resolve(JSON.stringify(plan()))
    await task
    flush()
    expect(h.hook().turns()[0].status).toBe("stopped")
    expect(h.hook().result()).toBeNull()
  })

  it("marks a failed turn and keeps the earlier answer", async () => {
    // An answer that fails validation twice is a failed turn.
    mocks.request
      .mockResolvedValueOnce(JSON.stringify(plan()))
      .mockResolvedValueOnce('{"message":')
      .mockResolvedValueOnce('{"message":')
    const h = mount()
    await h.hook().submit("Show launch")
    await h.hook().submit("Change it")
    await waitFor(() => expect(h.hook().error()).not.toBeNull())
    expect(
      h
        .hook()
        .turns()
        .map((turn) => turn.status)
    ).toEqual(["done", "error"])
    expect(h.hook().result()).toEqual(result())
  })

  it("replaces a failed turn when its question is sent again", async () => {
    mocks.request
      .mockResolvedValueOnce(JSON.stringify(plan()))
      .mockResolvedValueOnce('{"message":')
      .mockResolvedValueOnce('{"message":')
      .mockResolvedValueOnce(
        JSON.stringify({ ...plan(), message: "Changed context." })
      )
    const h = mount()
    await h.hook().submit("Show launch")
    await h.hook().submit("Change it")
    await waitFor(() => expect(h.hook().error()).not.toBeNull())
    await h.hook().submit("Change it")
    await waitFor(() =>
      expect(h.hook().result()?.message).toBe("Changed context.")
    )
    expect(
      h
        .hook()
        .turns()
        .map((turn) => [turn.question, turn.status])
    ).toEqual([
      ["Show launch", "done"],
      ["Change it", "done"],
    ])
  })

  it("keeps at most six turns", async () => {
    mocks.request.mockResolvedValue(JSON.stringify(plan()))
    const h = mount()
    for (let index = 0; index < 8; index += 1)
      await h.hook().submit(`Question ${index}`)
    await waitFor(() => expect(h.hook().turns()).toHaveLength(6))
    expect(
      h
        .hook()
        .turns()
        .map((turn) => turn.question)
    ).toEqual([2, 3, 4, 5, 6, 7].map((index) => `Question ${index}`))
  })

  it("brings the whole thread back after a reload, without asking again", async () => {
    mocks.request
      .mockResolvedValueOnce(JSON.stringify(plan()))
      .mockResolvedValueOnce(
        JSON.stringify({ ...plan(), message: "Shorter context." })
      )
    const first = mount()
    await first.hook().submit("Show launch")
    await first.hook().submit("Make it shorter")
    await waitFor(() => expect(first.hook().turns()).toHaveLength(2))
    first.view.unmount()

    const reloaded = mount()
    expect(reloaded.hook().restored()).toBe(true)
    expect(
      reloaded
        .hook()
        .turns()
        .map((turn) => [turn.question, turn.status, turn.result?.message])
    ).toEqual([
      ["Show launch", "done", "Here is the launch context."],
      ["Make it shorter", "done", "Shorter context."],
    ])
    expect(reloaded.hook().result()?.message).toBe("Shorter context.")
    expect(mocks.request).toHaveBeenCalledTimes(2)
  })

  it("keeps the answered turns when a follow-up is interrupted by a reload", async () => {
    mocks.request.mockResolvedValueOnce(JSON.stringify(plan()))
    const first = mount()
    await first.hook().submit("Show launch")
    mocks.request.mockReturnValueOnce(deferred<string>().promise)
    void first.hook().submit("Make it shorter")
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2))
    first.view.unmount()

    const reloaded = mount()
    expect(
      reloaded
        .hook()
        .turns()
        .map((turn) => turn.question)
    ).toEqual(["Show launch"])
    expect(reloaded.hook().interrupted()).toBe("Make it shorter")
  })

  it("restores a session saved before the thread existed", () => {
    // The version 1 shape: one answer and its conversation, no turns.
    localStorage.setItem(
      "ditto:home-session:v1:" +
        JSON.stringify(["user-a", "graph-a", "graph-a", "UTC"]),
      JSON.stringify({
        version: 1,
        backend: mocks.backend,
        savedAt: Date.now() - 1000,
        messages: [
          { id: "u", role: "user", content: "Show launch" },
          { id: "a", role: "assistant", content: plan().message },
        ],
        result: { plan: plan(), requests: [], dataRecipes: [] },
        pending: null,
      })
    )
    const h = mount()
    expect(h.hook().turns()).toEqual([
      expect.objectContaining({ question: "Show launch", status: "done" }),
    ])
    expect(h.hook().result()?.message).toBe(plan().message)
  })
})

describe("Home chat is a session in the main agent (DITTO-2915)", () => {
  beforeEach(() => mocks.request.mockReset())

  it("records each answered turn in one main-agent Home session", async () => {
    mocks.request
      .mockResolvedValueOnce(JSON.stringify(plan()))
      .mockResolvedValueOnce(
        JSON.stringify({ ...plan(), message: "Shorter context." })
      )
    const h = mount()
    await h.hook().submit("Show launch")
    await h.hook().submit("Make it shorter")
    await waitFor(() => expect(mocks.putTurn).toHaveBeenCalledTimes(2))
    const [first, second] = mocks.putTurn.mock.calls.map((call) => call[0])
    expect(first).toMatchObject({
      graphId: "graph-a",
      question: "Show launch",
      answer: "Here is the launch context.",
    })
    expect(first.user.uid).toBe("user-a")
    // One session: a follow-up is the same Home conversation.
    expect(second.sessionId).toBe(first.sessionId)
    expect(second.turnId).not.toBe(first.turnId)
    expect(h.hook().sessionId()).toBe(first.sessionId)
    // The stored view is the card plan, never fetched private rows.
    expect(first.view).toMatchObject({
      plan: { message: "Here is the launch context." },
    })
    expect(first.view).not.toHaveProperty("datasets")
  })

  it("starts a new session after a reset", async () => {
    mocks.request.mockResolvedValue(JSON.stringify(plan()))
    const h = mount()
    await h.hook().submit("Show launch")
    await waitFor(() => expect(mocks.putTurn).toHaveBeenCalledTimes(1))
    const before = mocks.putTurn.mock.calls[0][0].sessionId
    h.hook().reset()
    flush()
    expect(h.hook().sessionId()).toBeNull()
    await h.hook().submit("Something new")
    await waitFor(() => expect(mocks.putTurn).toHaveBeenCalledTimes(2))
    expect(mocks.putTurn.mock.calls[1][0].sessionId).not.toBe(before)
  })

  it("does not record a failed or stopped turn", async () => {
    mocks.request.mockRejectedValueOnce(new Error("boom"))
    const h = mount()
    await h.hook().submit("Show launch")
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.putTurn).not.toHaveBeenCalled()
  })

  // The shape the preview backend returned for a real two-turn Home session
  // (DITTO-2915 preview QA): a null filter and memory recipes, no datasets.
  it("keeps a session restored from the main agent on this device and refreshes its evidence", async () => {
    const brief = (id: string, title: string, sourceIds: string[]) => ({
      id,
      body: "- The photo archive migration is in progress.",
      title,
      layout: "brief",
      sourceIds,
    })
    mocks.memories.mockResolvedValue(undefined)
    mocks.getSession.mockResolvedValueOnce({
      sessionId: "a4190f15-72f0-428d-9e92-ed0507b57134",
      turns: [
        {
          turnId: "c9ab26c1-ab29-44ef-abce-d5547efb320d",
          question: "What have I been working on lately?",
          answer: "Here's a summary of your recent work.",
          view: {
            plan: {
              filter: null,
              panels: [
                brief("latest-projects", "Recent Projects", [
                  "memory:a",
                  "memory:b",
                ]),
              ],
              message: "Here's a summary of your recent work.",
            },
            requests: [],
            dataRecipes: [],
            memoryRecipe: {
              query: "recent projects",
              window: {
                since: "2026-11-10T23:13:33.129Z",
                until: "2026-11-17T23:13:33.129Z",
              },
              additionalQueries: ["recent accomplishments and progress"],
            },
          },
        },
        {
          turnId: "ef2114e8-627c-4527-8b4c-6f4c1ff484d8",
          question: "Which of those is most urgent?",
          answer: "The photo archive migration.\n\nOther things can wait.",
          view: {
            plan: {
              filter: null,
              panels: [
                brief("top_projects_urgency", "Most Urgent", ["memory:b"]),
              ],
              message: "The photo archive migration.\n\nOther things can wait.",
            },
            requests: [],
            dataRecipes: [],
            memoryRecipe: { query: "photo archive migration urgent" },
          },
        },
      ],
    })
    // On Home the graph comes from a query: after the session request's
    // await it can be pending, and reading a pending value throws.
    let graphPending = false
    let hook!: ReturnType<typeof useHomePanels>
    const Harness = () => {
      hook = useHomePanels({
        scopeKey: () => "graph-a",
        user: () => ({ uid: "user-a" }) as User,
        sources: () => [source()],
        graphId: () => {
          if (graphPending) throw new Error("pending graph read")
          return "graph-a"
        },
        timezone: () => "UTC",
      })
      return <div>{hook.result()?.message}</div>
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Harness />
      </QueryClientProvider>
    ))
    graphPending = true
    await waitFor(() => expect(hook.turns()).toHaveLength(2))
    // The evidence behind each restored answer is fetched again, in the
    // graph the session was asked for.
    await waitFor(() => expect(mocks.memories).toHaveBeenCalledTimes(2))
    expect(mocks.memories.mock.calls[0][0]).toMatchObject({
      graphId: "graph-a",
    })
    // And the thread is now this device's copy, so a reload is instant.
    const saved: string[] = []
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index)
      if (key?.startsWith("ditto:home-session"))
        saved.push(localStorage.getItem(key) ?? "")
    }
    expect(saved).toHaveLength(1)
    expect(saved[0]).toContain("a4190f15-72f0-428d-9e92-ed0507b57134")
  })

  it("brings the session back from the main agent when this device has none", async () => {
    mocks.getSession.mockResolvedValueOnce({
      sessionId: "server-session",
      turns: [
        {
          turnId: "t1",
          question: "Show launch",
          answer: "Here is the launch context.",
          view: {
            plan: plan(),
            requests: [],
            dataRecipes: [],
          },
        },
      ],
    })
    const h = mount()
    await waitFor(() => expect(h.hook().turns()).toHaveLength(1))
    expect(mocks.getSession.mock.calls[0][0]).toMatchObject({
      graphId: "graph-a",
    })
    expect(h.hook().restored()).toBe(true)
    expect(h.hook().sessionId()).toBe("server-session")
    expect(h.hook().result()?.message).toBe("Here is the launch context.")
    // A follow-up continues that same main-agent session.
    mocks.request.mockResolvedValueOnce(JSON.stringify(plan()))
    await h.hook().submit("And tomorrow?")
    await waitFor(() => expect(mocks.putTurn).toHaveBeenCalledTimes(1))
    expect(mocks.putTurn.mock.calls[0][0].sessionId).toBe("server-session")
  })

  it("ignores a late main-agent copy once a question has been asked", async () => {
    const late = deferred<unknown>()
    mocks.getSession.mockReturnValueOnce(late.promise)
    mocks.request.mockResolvedValueOnce(JSON.stringify(plan()))
    const h = mount()
    await h.hook().submit("Fresh question")
    late.resolve({
      sessionId: "server-session",
      turns: [
        {
          turnId: "t1",
          question: "Old question",
          answer: "Old answer",
          view: { plan: plan(), requests: [], dataRecipes: [] },
        },
      ],
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(
      h
        .hook()
        .turns()
        .map((turn) => turn.question)
    ).toEqual(["Fresh question"])
  })

  it("prefers this device's copy and does not ask the main agent", () => {
    writeHomeSession('["user-a","graph-a","graph-a","UTC"]', {
      backend: "https://api.test",
      sessionId: "local-session",
      messages: [],
      turns: [{ id: "t1", question: "Show launch", result: result() }],
      pending: null,
    })
    const h = mount()
    expect(h.hook().sessionId()).toBe("local-session")
    expect(mocks.getSession).not.toHaveBeenCalled()
  })
})
