import { createRoot, createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"
import type { Memory } from "@/types/memory"
import {
  actionResult,
  AGENT_REFRESH_TIMEOUT_MS,
  buildClientContext,
  canStepWithinDocument,
  CLIENT_CONTEXT_DEBOUNCE_MS,
  createLiveClientActions,
  createReplyWatcher,
  executeLiveAction,
  followClientEvents,
  LEDGER_RETENTION_MS,
  type LiveActionDriver,
  type LiveAgentRef,
  type LiveClientActionResult,
  type LiveClientContextMessage,
  type LiveClientSnapshot,
  type LiveReplyFrame,
  type LiveReplyOutcome,
  MAX_ACTION_ID_CHARS,
  MAX_ACTION_REPLY_CHARS,
  MAX_ACTION_SUMMARY_CHARS,
  parseClientAction,
  replyFromFeed,
} from "@/lib/liveClientActions"

const RESEARCH: LiveAgentRef = {
  agentId: "agent-research",
  name: "Research",
  main: false,
}
const MAIN: LiveAgentRef = { agentId: "main", name: "Main Ditto", main: true }

function fakeDriver(
  overrides: {
    navigate?: LiveActionDriver["navigate"]
    history?: LiveActionDriver["history"]
    submit?: LiveActionDriver["submit"]
  } = {}
) {
  const [snapshot, setSnapshot] = createSignal<LiveClientSnapshot>({
    route: "/",
    surface: "chats",
    activeAgentId: "main",
    activeThreadId: null,
  })
  let replyOutcome: LiveReplyOutcome = { text: "Done.", status: "completed" }
  const watcher = { wait: vi.fn(async () => replyOutcome), cancel: vi.fn() }
  const driver = {
    snapshot,
    navigate: vi.fn(overrides.navigate ?? (async () => true)),
    history: vi.fn<LiveActionDriver["history"]>(
      overrides.history ?? (async () => "Memory settings")
    ),
    resolveAgent: vi.fn((id: string | null) =>
      id === null || id === "main"
        ? MAIN
        : id === RESEARCH.agentId
          ? RESEARCH
          : null
    ),
    refreshAgents: vi.fn(async () => {}),
    openAgent: vi.fn(async () => true),
    focusAgent: vi.fn(async () => ({ ok: true, threadId: "thread-1" })),
    watchReply: vi.fn(() => watcher),
    submit: vi.fn<LiveActionDriver["submit"]>(
      overrides.submit ??
        (async () => ({
          status: "queued",
          turnID: "turn-1",
        }))
    ),
  } satisfies LiveActionDriver
  return {
    driver,
    watcher,
    setSnapshot,
    setReply: (outcome: LiveReplyOutcome) => {
      replyOutcome = outcome
    },
  }
}

const run = (
  action: Parameters<typeof executeLiveAction>[0],
  driver: LiveActionDriver | null,
  extra: Partial<Parameters<typeof executeLiveAction>[1]> = {}
) =>
  executeLiveAction(
    action,
    { driver: () => driver, ...extra },
    { promptInFlight: false }
  )

describe("parseClientAction", () => {
  it("accepts every contract action kind", () => {
    expect(
      parseClientAction({
        id: "a1",
        action: { kind: "navigate", destination: "settings.voice" },
      })
    ).toEqual({
      ok: true,
      id: "a1",
      action: { kind: "navigate", destination: "settings.voice" },
    })
    expect(
      parseClientAction({
        id: "a2",
        action: { kind: "open_agent", agentId: "x", newChat: true },
      })
    ).toMatchObject({ ok: true, action: { agentId: "x", newChat: true } })
    expect(
      parseClientAction({
        id: "a3",
        action: { kind: "new_chat", agentId: null },
      })
    ).toMatchObject({ ok: true, action: { kind: "new_chat", agentId: null } })
    expect(
      parseClientAction({
        id: "a4",
        action: { kind: "prompt_agent", agentId: null, text: " hi " },
      })
    ).toMatchObject({
      ok: true,
      action: { text: "hi", agentId: null, awaitReply: true },
    })
  })

  it("answers an over-long id as unsupported instead of dropping it", () => {
    const id = "x".repeat(MAX_ACTION_ID_CHARS + 1)
    expect(
      parseClientAction({
        id,
        action: { kind: "navigate", destination: "friends" },
      })
    ).toMatchObject({ ok: false, id, error: "unsupported" })
    expect(
      parseClientAction({
        id: "y".repeat(MAX_ACTION_ID_CHARS),
        action: { kind: "navigate", destination: "friends" },
      })
    ).toMatchObject({ ok: true })
  })

  it("answers malformed actions as unsupported and drops frames without an id", () => {
    expect(parseClientAction({ action: { kind: "navigate" } })).toBeNull()
    expect(parseClientAction({ id: "", action: {} })).toBeNull()
    expect(parseClientAction("nope")).toBeNull()
    for (const action of [
      undefined,
      { kind: "navigate" },
      { kind: "open_agent" },
      { kind: "new_chat", agentId: 7 },
      { kind: "prompt_agent", text: "" },
      { kind: "prompt_agent", text: "x".repeat(9000) },
      { kind: "set_live_view", view: "expanded" },
      { kind: "set_live_view", view: "orb" },
      { kind: "delete_everything" },
    ]) {
      expect(
        parseClientAction({ id: "bad", action }),
        JSON.stringify(action)
      ).toMatchObject({ ok: false, id: "bad", error: "unsupported" })
    }
  })
})

describe("actionResult", () => {
  it("bounds summary and reply and only carries a reply on success", () => {
    const ok = actionResult("x", {
      ok: true,
      summary: "s".repeat(900),
      reply: "r".repeat(9000),
    })
    expect(ok.summary.length).toBeLessThanOrEqual(MAX_ACTION_SUMMARY_CHARS)
    expect(ok.reply!.length).toBeLessThanOrEqual(MAX_ACTION_REPLY_CHARS)
    expect(ok.error).toBeNull()
    const failed = actionResult("x", {
      ok: false,
      error: "busy",
      summary: "No.",
    })
    expect(failed).toEqual({
      type: "client_action_result",
      id: "x",
      ok: false,
      summary: "No.",
      error: "busy",
      reply: null,
    })
  })
})

describe("executeLiveAction", () => {
  it("navigates to a registered destination", async () => {
    const { driver } = fakeDriver()
    const outcome = await run(
      { kind: "navigate", destination: "ai.groups" },
      driver
    )
    expect(outcome).toEqual({ ok: true, summary: "Opened Spaces & sharing." })
    expect(driver.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ key: "ai.groups" })
    )
  })

  it("rejects an unknown destination without navigating", async () => {
    const { driver } = fakeDriver()
    expect(
      await run({ kind: "navigate", destination: "the-moon" }, driver)
    ).toMatchObject({ ok: false, error: "unknown_destination" })
    expect(driver.navigate).not.toHaveBeenCalled()
  })

  it("steps history for the reserved history destinations", async () => {
    const { driver } = fakeDriver()
    expect(
      await run({ kind: "navigate", destination: "history.back" }, driver)
    ).toEqual({ ok: true, summary: "Went back to Memory settings." })
    expect(driver.history).toHaveBeenLastCalledWith("back")
    expect(
      await run({ kind: "navigate", destination: "history.forward" }, driver)
    ).toEqual({ ok: true, summary: "Went forward to Memory settings." })
    expect(driver.history).toHaveBeenLastCalledWith("forward")
    expect(driver.navigate).not.toHaveBeenCalled()
  })

  it("answers unsupported when there is no history entry that way", async () => {
    const { driver } = fakeDriver({ history: async () => null })
    for (const destination of ["history.back", "history.forward"]) {
      expect(
        await run({ kind: "navigate", destination }, driver)
      ).toMatchObject({ ok: false, error: "unsupported" })
    }
  })

  it("never lists the reserved history destinations", () => {
    expect(
      buildClientContext({
        route: "/",
        surface: "chats",
        activeAgentId: null,
        activeThreadId: null,
      }).destinations.filter((entry) => entry.key.startsWith("history."))
    ).toEqual([])
  })

  it("reports a held navigation as busy", async () => {
    const { driver } = fakeDriver({ navigate: vi.fn(async () => false) })
    expect(
      await run({ kind: "navigate", destination: "friends" }, driver)
    ).toMatchObject({ ok: false, error: "busy" })
  })

  it("opens an agent, or a new chat with it", async () => {
    const { driver } = fakeDriver()
    expect(
      await run(
        { kind: "open_agent", agentId: RESEARCH.agentId, newChat: false },
        driver
      )
    ).toEqual({ ok: true, summary: "Opened Research." })
    expect(driver.openAgent).toHaveBeenLastCalledWith(RESEARCH, {
      newChat: false,
    })
    expect(
      await run(
        { kind: "open_agent", agentId: RESEARCH.agentId, newChat: true },
        driver
      )
    ).toEqual({ ok: true, summary: "Started a new chat with Research." })
    expect(driver.openAgent).toHaveBeenLastCalledWith(RESEARCH, {
      newChat: true,
    })
  })

  it("starts a new chat with the active agent when agentId is null", async () => {
    const { driver } = fakeDriver()
    expect(await run({ kind: "new_chat", agentId: null }, driver)).toEqual({
      ok: true,
      summary: "Started a new chat with Main Ditto.",
    })
    expect(driver.resolveAgent).toHaveBeenCalledWith(null)
    expect(driver.openAgent).toHaveBeenCalledWith(MAIN, { newChat: true })
  })

  it("rejects an agent still unknown after refetching the agent list", async () => {
    const { driver } = fakeDriver()
    for (const action of [
      { kind: "open_agent", agentId: "ghost", newChat: false },
      { kind: "new_chat", agentId: "ghost" },
      { kind: "prompt_agent", agentId: "ghost", text: "hi", awaitReply: true },
    ] as const) {
      expect(await run(action, driver)).toMatchObject({
        ok: false,
        error: "unknown_agent",
      })
    }
    expect(driver.openAgent).not.toHaveBeenCalled()
    expect(driver.submit).not.toHaveBeenCalled()
    // Each action refetched once before giving up.
    expect(driver.refreshAgents).toHaveBeenCalledTimes(3)
  })

  it.each([
    [
      "open_agent",
      { kind: "open_agent", agentId: "agent-new", newChat: true },
      "Started a new chat with Fresh agent.",
    ],
    [
      "new_chat",
      { kind: "new_chat", agentId: "agent-new" },
      "Started a new chat with Fresh agent.",
    ],
    [
      "prompt_agent",
      {
        kind: "prompt_agent",
        agentId: "agent-new",
        text: "Say hi",
        awaitReply: true,
      },
      "Fresh agent replied.",
    ],
  ] as const)(
    "%s finds an agent the server just created after a refetch",
    async (_kind, action, summary) => {
      const { driver } = fakeDriver()
      const created: LiveAgentRef = {
        agentId: "agent-new",
        name: "Fresh agent",
        main: false,
      }
      let listed = false
      const resolve = driver.resolveAgent.getMockImplementation()!
      driver.resolveAgent.mockImplementation((id) =>
        id === created.agentId ? (listed ? created : null) : resolve(id)
      )
      driver.refreshAgents.mockImplementation(async () => {
        listed = true
      })
      expect(await run(action, driver)).toMatchObject({ ok: true, summary })
      expect(driver.refreshAgents).toHaveBeenCalledOnce()
      if (action.kind === "prompt_agent")
        expect(driver.focusAgent).toHaveBeenCalledWith(created)
      else
        expect(driver.openAgent).toHaveBeenCalledWith(created, {
          newChat: true,
        })
    }
  )

  it("bounds the agent refetch at 3s", async () => {
    vi.useFakeTimers()
    try {
      const { driver } = fakeDriver()
      driver.refreshAgents.mockImplementation(() => new Promise(() => {}))
      const outcome = run(
        { kind: "open_agent", agentId: "ghost", newChat: false },
        driver
      )
      await vi.advanceTimersByTimeAsync(AGENT_REFRESH_TIMEOUT_MS - 1)
      let settled = false
      void outcome.then(() => {
        settled = true
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await expect(outcome).resolves.toMatchObject({ error: "unknown_agent" })
    } finally {
      vi.useRealTimers()
    }
  })

  it("never refetches for the active agent or a known one", async () => {
    const { driver } = fakeDriver()
    await run({ kind: "new_chat", agentId: null }, driver)
    await run({ kind: "open_agent", agentId: "main", newChat: false }, driver)
    expect(driver.refreshAgents).not.toHaveBeenCalled()
  })

  it("prompts Main's chat when asked for main from another agent", async () => {
    const { driver, setSnapshot } = fakeDriver()
    setSnapshot({
      route: "/chat/t-ops",
      surface: "chat",
      activeAgentId: RESEARCH.agentId,
      activeThreadId: "t-ops",
    })
    await run(
      { kind: "prompt_agent", agentId: "main", text: "hi", awaitReply: false },
      driver
    )
    expect(driver.focusAgent).toHaveBeenCalledWith(MAIN)
  })

  it("prompts an agent through the composer and returns its reply", async () => {
    const { driver, watcher } = fakeDriver()
    const outcome = await run(
      {
        kind: "prompt_agent",
        agentId: RESEARCH.agentId,
        text: "Summarize the plan",
        awaitReply: true,
      },
      driver
    )
    expect(outcome).toEqual({
      ok: true,
      summary: "Research replied.",
      reply: "Done.",
    })
    expect(driver.focusAgent).toHaveBeenCalledWith(RESEARCH)
    // Observation starts before the send so no early frame is missed.
    expect(driver.watchReply.mock.invocationCallOrder[0]).toBeLessThan(
      driver.submit.mock.invocationCallOrder[0]
    )
    expect(driver.submit).toHaveBeenCalledWith(
      "Summarize the plan",
      "thread-1",
      expect.any(AbortSignal)
    )
    expect(watcher.wait).toHaveBeenCalledWith(
      { status: "queued", turnID: "turn-1" },
      75_000
    )
  })

  it("returns ok with the partial reply when the cap hits first", async () => {
    const { driver, setReply } = fakeDriver()
    setReply({ text: "Halfway", status: "partial" })
    expect(
      await run(
        { kind: "prompt_agent", agentId: null, text: "go", awaitReply: true },
        driver
      )
    ).toEqual({
      ok: true,
      summary: "Main Ditto is still working; this is the reply so far.",
      reply: "Halfway",
    })
  })

  it("sends without waiting when awaitReply is false", async () => {
    const { driver } = fakeDriver()
    expect(
      await run(
        { kind: "prompt_agent", agentId: null, text: "go", awaitReply: false },
        driver
      )
    ).toEqual({ ok: true, summary: "Sent your message to Main Ditto." })
    expect(driver.watchReply).not.toHaveBeenCalled()
  })

  it.each([
    ["failed", "send_failed"],
    ["cancelled", "send_failed"],
    ["unavailable", "send_failed"],
    ["blocked", "not_allowed"],
  ] as const)("maps a %s receipt to %s", async (status, error) => {
    const { driver, watcher } = fakeDriver({
      submit: vi.fn(async () => ({ status })),
    })
    expect(
      await run(
        { kind: "prompt_agent", agentId: null, text: "go", awaitReply: true },
        driver
      )
    ).toMatchObject({ ok: false, error })
    expect(watcher.cancel).toHaveBeenCalled()
  })

  it.each(["", "   \n"])(
    "reports an uncaptured reply (%j) as null",
    async (text) => {
      const { driver, setReply } = fakeDriver()
      setReply({ text, status: "partial" })
      const outcome = await run(
        { kind: "prompt_agent", agentId: null, text: "go", awaitReply: true },
        driver
      )
      expect(actionResult("p", outcome).reply).toBeNull()
      expect(actionResult("p", outcome).ok).toBe(true)
    }
  )

  it("maps a failed reply to send_failed", async () => {
    const { driver, setReply } = fakeDriver()
    setReply({ text: "", status: "failed" })
    expect(
      await run(
        { kind: "prompt_agent", agentId: null, text: "go", awaitReply: true },
        driver
      )
    ).toMatchObject({ ok: false, error: "send_failed" })
  })

  it("lets only one of two concurrent prompts through", async () => {
    const { driver } = fakeDriver()
    const state = { promptInFlight: false }
    const prompt = (text: string) =>
      executeLiveAction(
        { kind: "prompt_agent", agentId: null, text, awaitReply: false },
        { driver: () => driver },
        state
      )
    // Both start before either has resolved its agent.
    const [first, second] = await Promise.all([prompt("one"), prompt("two")])
    expect(first).toMatchObject({ ok: true })
    expect(second).toMatchObject({ ok: false, error: "busy" })
    expect(driver.submit).toHaveBeenCalledOnce()
    expect(driver.submit).toHaveBeenCalledWith(
      "one",
      "thread-1",
      expect.any(AbortSignal)
    )
    expect(state.promptInFlight).toBe(false)
  })

  it("releases the prompt guard when the agent is unknown", async () => {
    const { driver } = fakeDriver()
    const state = { promptInFlight: false }
    await executeLiveAction(
      { kind: "prompt_agent", agentId: "ghost", text: "x", awaitReply: false },
      { driver: () => driver },
      state
    )
    expect(state.promptInFlight).toBe(false)
  })

  it.each([
    [
      "resolves",
      () => Promise.resolve({ text: "Done.", status: "completed" as const }),
    ],
    ["rejects", () => Promise.reject(new Error("watcher broke"))],
  ])(
    "detaches from the session signal when the reply %s",
    async (_how, wait) => {
      const { driver, watcher } = fakeDriver()
      watcher.wait.mockImplementation(wait)
      const session = new AbortController()
      const listeners = new Set<EventListenerOrEventListenerObject>()
      const add = session.signal.addEventListener.bind(session.signal)
      const remove = session.signal.removeEventListener.bind(session.signal)
      vi.spyOn(session.signal, "addEventListener").mockImplementation(
        (type, listener, options) => {
          if (type === "abort" && listener) listeners.add(listener)
          add(type, listener, options)
        }
      )
      vi.spyOn(session.signal, "removeEventListener").mockImplementation(
        (type, listener, options) => {
          if (type === "abort" && listener) listeners.delete(listener)
          remove(type, listener, options)
        }
      )
      for (let index = 0; index < 3; index++) {
        await executeLiveAction(
          { kind: "prompt_agent", agentId: null, text: "go", awaitReply: true },
          { driver: () => driver },
          { promptInFlight: false },
          session.signal
        ).catch(() => undefined)
      }
      expect(listeners.size).toBe(0)
    }
  )

  it("refuses a second prompt while one is in flight", async () => {
    const { driver } = fakeDriver()
    const state = { promptInFlight: true }
    expect(
      await executeLiveAction(
        { kind: "prompt_agent", agentId: null, text: "go", awaitReply: true },
        { driver: () => driver },
        state
      )
    ).toMatchObject({ ok: false, error: "busy" })
    expect(driver.submit).not.toHaveBeenCalled()
  })

  it("is unsupported before the in-router bridge registers", async () => {
    expect(
      await run({ kind: "navigate", destination: "friends" }, null)
    ).toMatchObject({ ok: false, error: "unsupported" })
  })
})

describe("createLiveClientActions", () => {
  let dispose: (() => void) | undefined
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    dispose?.()
    dispose = undefined
    vi.useRealTimers()
  })

  function session(driver: LiveActionDriver | null, ready = true) {
    const contexts: LiveClientContextMessage[] = []
    const [isReady, setReady] = createSignal(ready)
    const actions = createRoot((d) => {
      dispose = d
      return createLiveClientActions({
        driver: () => driver,
        sessionReady: isReady,
        sendContext: (message) => contexts.push(message),
      })
    })
    return { actions, contexts, setReady }
  }

  it("sends client_context immediately on session_started", () => {
    const { driver } = fakeDriver()
    const { actions, contexts } = session(driver)
    actions.sessionStarted()
    expect(contexts).toHaveLength(1)
    expect(contexts[0]).toMatchObject({
      type: "client_context",
      route: "/",
      surface: "chats",
      activeAgentId: "main",
      activeThreadId: null,
    })
    expect(contexts[0].destinations.length).toBeGreaterThan(30)
  })

  it("debounces route, agent and thread changes by 250ms", async () => {
    const { driver, setSnapshot } = fakeDriver()
    const { actions, contexts } = session(driver)
    actions.sessionStarted()
    flush()
    setSnapshot({
      route: "/chat/t1",
      surface: "chat",
      activeAgentId: "agent-research",
      activeThreadId: "t1",
    })
    setSnapshot({
      route: "/chat/t2",
      surface: "chat",
      activeAgentId: "agent-research",
      activeThreadId: "t2",
    })
    flush()
    await vi.advanceTimersByTimeAsync(CLIENT_CONTEXT_DEBOUNCE_MS - 1)
    expect(contexts).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(contexts).toHaveLength(2)
    expect(contexts[1]).toMatchObject({ activeThreadId: "t2" })
  })

  it("sends nothing before the session has started", async () => {
    const { driver, setSnapshot } = fakeDriver()
    const { actions, contexts } = session(driver, false)
    actions.sessionStarted()
    flush()
    setSnapshot({
      route: "/friends",
      surface: "friends",
      activeAgentId: null,
      activeThreadId: null,
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(contexts).toHaveLength(0)
  })

  it("answers every action exactly once and never runs an id twice", async () => {
    const { driver } = fakeDriver()
    let resolveSubmit!: (receipt: ComposeSubmitReceipt) => void
    driver.submit.mockImplementation(
      () =>
        new Promise<ComposeSubmitReceipt>((resolve) => {
          resolveSubmit = resolve
        })
    )
    const { actions } = session(driver)
    const replies: LiveClientActionResult[] = []
    const frame = {
      id: "prompt-1",
      action: { kind: "prompt_agent", agentId: null, text: "go" },
    }
    actions.handle(frame, (result) => replies.push(result))
    // The same id arriving again while running (e.g. on a resumed socket).
    actions.handle(frame, (result) => replies.push(result))
    await vi.advanceTimersByTimeAsync(0)
    expect(driver.submit).toHaveBeenCalledOnce()
    expect(replies).toEqual([])
    resolveSubmit({ status: "queued", turnID: "turn-1" })
    await vi.advanceTimersByTimeAsync(0)
    // One answer per delivery, from the one execution.
    expect(replies).toHaveLength(2)
    expect(replies[0]).toMatchObject({ id: "prompt-1", ok: true })
    expect(replies[1]).toEqual(replies[0])
    // After it finished, a replay is answered from the ledger, not re-sent.
    actions.handle(frame, (result) => replies.push(result))
    expect(replies).toHaveLength(3)
    expect(replies[2]).toEqual(replies[0])
    expect(driver.submit).toHaveBeenCalledOnce()
  })

  it("sends a fresh client_context right before every result", async () => {
    const { driver, setSnapshot } = fakeDriver()
    driver.navigate.mockImplementation(async () => {
      setSnapshot({
        route: "/settings/groups",
        surface: "ai.groups",
        activeAgentId: null,
        activeThreadId: null,
      })
      return true
    })
    const order: string[] = []
    const contexts: LiveClientContextMessage[] = []
    const actions = createRoot((d) => {
      dispose = d
      return createLiveClientActions({
        driver: () => driver,
        sessionReady: () => true,
        sendContext: (message) => {
          contexts.push(message)
          order.push(`context:${message.surface}`)
        },
      })
    })
    actions.handle(
      { id: "n1", action: { kind: "navigate", destination: "ai.groups" } },
      (result) => order.push(`result:${result.id}`)
    )
    await vi.advanceTimersByTimeAsync(0)
    // Undebounced and sent even though nothing changed since the last one.
    actions.handle(
      { id: "n1", action: { kind: "navigate", destination: "ai.groups" } },
      (result) => order.push(`result:${result.id}`)
    )
    actions.handle({ id: "bad", action: { kind: "teleport" } }, (result) =>
      order.push(`result:${result.id}`)
    )
    expect(order).toEqual([
      "context:ai.groups",
      "result:n1",
      "context:ai.groups",
      "result:n1",
      "context:ai.groups",
      "result:bad",
    ])
  })

  it("answers every delivery of a running action, including a replay", async () => {
    const { driver } = fakeDriver()
    let finish!: (receipt: ComposeSubmitReceipt) => void
    driver.submit.mockImplementation(
      () =>
        new Promise<ComposeSubmitReceipt>((resolve) => {
          finish = resolve
        })
    )
    const { actions } = session(driver)
    const first: LiveClientActionResult[] = []
    const replayed: LiveClientActionResult[] = []
    const frame = {
      id: "p-replay",
      action: { kind: "prompt_agent", agentId: null, text: "go" },
    }
    actions.handle(frame, (result) => first.push(result))
    await vi.advanceTimersByTimeAsync(0)
    // The reconnected socket delivers the same id while it is still running.
    actions.handle(frame, (result) => replayed.push(result))
    finish({ status: "queued", turnID: "t" })
    await vi.advanceTimersByTimeAsync(0)
    expect(driver.submit).toHaveBeenCalledOnce()
    expect(first).toHaveLength(1)
    expect(replayed).toEqual(first)
  })

  it("keeps ids through hundreds of later actions and the protocol window", async () => {
    const { driver } = fakeDriver()
    const { actions } = session(driver)
    const navigate = (id: string) =>
      actions.handle(
        { id, action: { kind: "navigate", destination: "friends" } },
        () => {}
      )
    for (let index = 0; index < 400; index++) navigate(`n-${index}`)
    await vi.advanceTimersByTimeAsync(0)
    expect(driver.navigate).toHaveBeenCalledTimes(400)
    await vi.advanceTimersByTimeAsync(LEDGER_RETENTION_MS - 1000)
    const replies: LiveClientActionResult[] = []
    actions.handle(
      { id: "n-0", action: { kind: "navigate", destination: "friends" } },
      (result) => replies.push(result)
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(driver.navigate).toHaveBeenCalledTimes(400)
    expect(replies).toEqual([expect.objectContaining({ id: "n-0", ok: true })])
  })

  it("stops a running prompt when the Live session ends", async () => {
    const { driver } = fakeDriver()
    let submitSignal: AbortSignal | undefined
    driver.submit.mockImplementation(async (_text, _thread, signal) => {
      submitSignal = signal
      return new Promise<ComposeSubmitReceipt>((resolve) =>
        signal.addEventListener("abort", () =>
          resolve({ status: "cancelled", reason: "Live Mode ended." })
        )
      )
    })
    const { actions } = session(driver)
    const replies: LiveClientActionResult[] = []
    actions.handle(
      {
        id: "p-end",
        action: { kind: "prompt_agent", agentId: null, text: "x" },
      },
      (result) => replies.push(result)
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(submitSignal?.aborted).toBe(false)
    actions.sessionEnded()
    await vi.advanceTimersByTimeAsync(0)
    expect(submitSignal?.aborted).toBe(true)
    expect(replies).toEqual([
      expect.objectContaining({ id: "p-end", ok: false, error: "timeout" }),
    ])
    // The next session's actions run normally.
    driver.submit.mockImplementation(async () => ({ status: "queued" }))
    actions.handle(
      {
        id: "p-next",
        action: {
          kind: "prompt_agent",
          agentId: null,
          text: "y",
          awaitReply: false,
        },
      },
      (result) => replies.push(result)
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(replies.at(-1)).toMatchObject({ id: "p-next", ok: true })
  })

  it("stops waiting on a reply when the Live session ends", async () => {
    const { driver, watcher } = fakeDriver()
    watcher.wait.mockImplementation(() => new Promise(() => {}))
    const { actions } = session(driver)
    const replies: LiveClientActionResult[] = []
    actions.handle(
      {
        id: "p-wait",
        action: { kind: "prompt_agent", agentId: null, text: "x" },
      },
      (result) => replies.push(result)
    )
    await vi.advanceTimersByTimeAsync(0)
    actions.sessionEnded()
    await vi.advanceTimersByTimeAsync(0)
    expect(replies).toEqual([
      expect.objectContaining({ id: "p-wait", error: "timeout" }),
    ])
    expect(watcher.cancel).toHaveBeenCalled()
  })

  it("answers an invalid action with its error and remembers it", () => {
    const { driver } = fakeDriver()
    const { actions } = session(driver)
    const replies: LiveClientActionResult[] = []
    actions.handle({ id: "x", action: { kind: "teleport" } }, (result) =>
      replies.push(result)
    )
    actions.handle({ id: "x", action: { kind: "teleport" } }, (result) =>
      replies.push(result)
    )
    expect(replies).toHaveLength(2)
    expect(replies[0]).toMatchObject({ ok: false, error: "unsupported" })
  })

  it("answers busy for a second prompt while the first is running", async () => {
    const { driver } = fakeDriver()
    driver.submit.mockImplementation(() => new Promise(() => {}))
    const { actions } = session(driver)
    const replies: LiveClientActionResult[] = []
    const prompt = (id: string) =>
      actions.handle(
        { id, action: { kind: "prompt_agent", agentId: null, text: id } },
        (result) => replies.push(result)
      )
    prompt("p1")
    await vi.advanceTimersByTimeAsync(0)
    prompt("p2")
    await vi.advanceTimersByTimeAsync(0)
    expect(replies).toEqual([
      expect.objectContaining({ id: "p2", ok: false, error: "busy" }),
    ])
  })

  it("reports the new surface right after an action without waiting for the debounce", async () => {
    const { driver, setSnapshot } = fakeDriver()
    driver.navigate.mockImplementation(async () => {
      setSnapshot({
        route: "/friends",
        surface: "friends",
        activeAgentId: null,
        activeThreadId: null,
      })
      return true
    })
    const { actions, contexts } = session(driver)
    actions.sessionStarted()
    actions.handle(
      { id: "n1", action: { kind: "navigate", destination: "friends" } },
      () => {}
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(contexts.at(-1)).toMatchObject({ surface: "friends" })
    await vi.advanceTimersByTimeAsync(CLIENT_CONTEXT_DEBOUNCE_MS)
    // The debounced copy is identical, so it is not sent again.
    expect(contexts).toHaveLength(2)
  })
})

describe("createReplyWatcher", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function socket() {
    const listeners = new Set<(frame: LiveReplyFrame) => void>()
    return {
      subscribe: (listener: (frame: LiveReplyFrame) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      emit: (frame: LiveReplyFrame) => listeners.forEach((l) => l(frame)),
      listeners,
    }
  }

  it("collects the receipt's turn, ignoring other turns, until stream.done", async () => {
    const chat = socket()
    const watcher = createReplyWatcher({ subscribe: chat.subscribe })
    // Frames that arrive before the receipt resolves are kept.
    chat.emit({ type: "stream.start", turnID: "turn-1" })
    chat.emit({ type: "chat.content", turnID: "turn-1", content: "Hello" })
    const wait = watcher.wait({ status: "queued", turnID: "turn-1" }, 75_000)
    chat.emit({ type: "chat.content", turnID: "other", content: "nope" })
    chat.emit({ type: "chat.content", messageID: "turn-1", content: " there" })
    chat.emit({ type: "stream.done", turnID: "turn-1" })
    await expect(wait).resolves.toEqual({
      text: "Hello there",
      status: "completed",
    })
    expect(chat.listeners.size).toBe(0)
  })

  it("fails on stream.error or a failed queue row", async () => {
    for (const frame of [
      { type: "stream.error", turnID: "t" },
      { type: "message", turnID: "t", status: "canceled" },
    ]) {
      const chat = socket()
      const watcher = createReplyWatcher({ subscribe: chat.subscribe })
      const wait = watcher.wait({ status: "started", turnID: "t" }, 75_000)
      chat.emit(frame)
      await expect(wait).resolves.toMatchObject({ status: "failed" })
    }
  })

  it("adopts the turn on the target thread that names the prompt when no turn id came back", async () => {
    const chat = socket()
    const watcher = createReplyWatcher({
      subscribe: chat.subscribe,
      threadId: "thread-1",
      prompt: "Ship it?",
    })
    const wait = watcher.wait({ status: "started" }, 75_000)
    const input = { input: [{ type: "text", content: "Ship it?" }] }
    chat.emit({
      type: "stream.start",
      threadID: "thread-9",
      turnID: "x",
      data: input,
    })
    chat.emit({
      type: "stream.start",
      threadID: "thread-1",
      turnID: "mine",
      data: input,
    })
    chat.emit({
      type: "chat.content",
      threadID: "thread-1",
      turnID: "mine",
      content: "Yes",
    })
    chat.emit({
      type: "chat.content",
      threadID: "thread-9",
      turnID: "x",
      content: "No",
    })
    chat.emit({
      type: "message",
      threadID: "thread-1",
      turnID: "mine",
      status: "completed",
    })
    await expect(wait).resolves.toEqual({ text: "Yes", status: "completed" })
  })

  it("ignores another thread's stream named only by its thread topic", async () => {
    const chat = socket()
    const watcher = createReplyWatcher({
      subscribe: chat.subscribe,
      threadId: "thread-1",
      prompt: "Same words",
    })
    const wait = watcher.wait({ status: "started" }, 75_000)
    const foreign = "thread:user-1\u0000thread-9"
    // Even the same prompt text on another thread is not this send.
    chat.emit({
      type: "stream.start",
      topic: foreign,
      turnID: "theirs",
      content: "Same words",
    })
    chat.emit({
      type: "chat.content",
      topic: foreign,
      turnID: "theirs",
      content: "Not yours",
    })
    const mine = "thread:user-1\u0000thread-1"
    chat.emit({
      type: "stream.start",
      topic: mine,
      turnID: "mine",
      content: "Same words",
    })
    chat.emit({
      type: "chat.content",
      topic: mine,
      turnID: "mine",
      content: "Yours",
    })
    chat.emit({ type: "stream.done", topic: mine, turnID: "mine" })
    await expect(wait).resolves.toEqual({ text: "Yours", status: "completed" })
  })

  it("does not adopt another send on the same thread, or any thread without a threadId", async () => {
    for (const threadId of ["thread-1", undefined]) {
      const chat = socket()
      let streaming = false
      const watcher = createReplyWatcher({
        subscribe: chat.subscribe,
        threadId,
        prompt: "Mine",
        isStreaming: () => streaming,
        readFinalReply: () => "My reply from the feed",
        pollMs: 100,
      })
      const wait = watcher.wait({ status: "started" }, 75_000)
      // Someone else's send, and one that does not say what it answers.
      chat.emit({
        type: "stream.start",
        threadID: "thread-1",
        turnID: "other",
        content: "Theirs",
      })
      chat.emit({
        type: "chat.content",
        threadID: "thread-1",
        turnID: "other",
        content: "Not mine",
      })
      chat.emit({
        type: "stream.start",
        threadID: "thread-1",
        turnID: "unknown",
      })
      chat.emit({
        type: "chat.content",
        threadID: "thread-1",
        turnID: "unknown",
        content: "Unknown",
      })
      chat.emit({ type: "stream.done", threadID: "thread-1", turnID: "other" })
      chat.emit({
        type: "stream.done",
        threadID: "thread-1",
        turnID: "unknown",
      })
      streaming = true
      await vi.advanceTimersByTimeAsync(100)
      streaming = false
      await vi.advanceTimersByTimeAsync(100)
      await expect(wait).resolves.toEqual({
        text: "My reply from the feed",
        status: "completed",
      })
    }
  })

  it("reads the feed for a legacy send that finished before its receipt", async () => {
    const chat = socket()
    const watcher = createReplyWatcher({
      subscribe: chat.subscribe,
      readFinalReply: () => "From the feed",
    })
    await expect(
      watcher.wait({ status: "completed" }, 75_000)
    ).resolves.toEqual({ text: "From the feed", status: "completed" })
  })

  it("returns the partial reply at the cap", async () => {
    const chat = socket()
    const watcher = createReplyWatcher({ subscribe: chat.subscribe })
    const wait = watcher.wait({ status: "queued", turnID: "t" }, 75_000)
    chat.emit({ type: "chat.content", turnID: "t", content: "Still going" })
    await vi.advanceTimersByTimeAsync(75_000)
    await expect(wait).resolves.toEqual({
      text: "Still going",
      status: "partial",
    })
    expect(chat.listeners.size).toBe(0)
  })

  it("falls back to the streaming flag when no socket frames arrive", async () => {
    const chat = socket()
    let streaming = false
    const watcher = createReplyWatcher({
      subscribe: chat.subscribe,
      isStreaming: () => streaming,
      readFinalReply: () => "Finished",
      pollMs: 100,
    })
    const wait = watcher.wait({ status: "started" }, 75_000)
    streaming = true
    await vi.advanceTimersByTimeAsync(100)
    streaming = false
    await vi.advanceTimersByTimeAsync(100)
    await expect(wait).resolves.toEqual({
      text: "Finished",
      status: "completed",
    })
  })

  it("stops listening when cancelled", () => {
    const chat = socket()
    const watcher = createReplyWatcher({ subscribe: chat.subscribe })
    watcher.cancel()
    expect(chat.listeners.size).toBe(0)
  })
})

describe("canStepWithinDocument", () => {
  const nav = (
    current: number,
    entries: Array<{ index: number; sameDocument: boolean }>
  ) => ({ currentEntry: { index: current }, entries: () => entries })
  const none = { depth: null, loadDepth: null, maxDepth: null }

  it("uses the Navigation API's per-entry sameDocument", () => {
    const navigation = nav(2, [
      { index: 0, sameDocument: false },
      { index: 1, sameDocument: true },
      { index: 2, sameDocument: true },
      { index: 3, sameDocument: false },
    ])
    expect(canStepWithinDocument("back", { navigation, ...none })).toBe(true)
    // A same-origin entry from another document would reload the page.
    expect(canStepWithinDocument("forward", { navigation, ...none })).toBe(
      false
    )
    expect(
      canStepWithinDocument("back", {
        navigation: nav(1, [
          { index: 0, sameDocument: false },
          { index: 1, sameDocument: true },
        ]),
        ...none,
      })
    ).toBe(false)
    expect(
      canStepWithinDocument("back", {
        navigation: nav(0, [{ index: 0, sameDocument: true }]),
        ...none,
      })
    ).toBe(false)
  })

  it("falls back to router depths this document has seen", () => {
    const at = (depth: number) => ({ depth, loadDepth: 3, maxDepth: 6 })
    expect(canStepWithinDocument("back", at(3))).toBe(false)
    expect(canStepWithinDocument("back", at(4))).toBe(true)
    expect(canStepWithinDocument("forward", at(5))).toBe(true)
    expect(canStepWithinDocument("forward", at(6))).toBe(false)
    expect(canStepWithinDocument("back", none)).toBe(false)
  })
})

describe("followClientEvents", () => {
  function fakeClient() {
    const listeners = new Set<(frame: LiveReplyFrame) => void>()
    return {
      onEvent: (listener: (frame: LiveReplyFrame) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      emit: (frame: LiveReplyFrame) => listeners.forEach((l) => l(frame)),
      listeners,
    }
  }

  it("attaches to a client that appears after the watcher started", async () => {
    vi.useFakeTimers()
    try {
      const [client, setClient] = createSignal<ReturnType<
        typeof fakeClient
      > | null>(null)
      const watcher = createReplyWatcher({
        subscribe: (listener) => followClientEvents(client, listener),
      })
      const wait = watcher.wait({ status: "queued", turnID: "t" }, 75_000)
      const late = fakeClient()
      setClient(late)
      flush()
      late.emit({ type: "chat.content", turnID: "t", content: "Hello" })
      late.emit({ type: "stream.done", turnID: "t" })
      await expect(wait).resolves.toEqual({
        text: "Hello",
        status: "completed",
      })
      expect(late.listeners.size).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it("rebinds when the client is replaced and detaches on dispose", () => {
    const first = fakeClient()
    const second = fakeClient()
    const [client, setClient] = createSignal<ReturnType<
      typeof fakeClient
    > | null>(first)
    const seen: string[] = []
    const stop = followClientEvents(client, (frame: LiveReplyFrame) =>
      seen.push(frame.type)
    )
    first.emit({ type: "a" })
    setClient(second)
    flush()
    first.emit({ type: "lost" })
    second.emit({ type: "b" })
    setClient(null)
    flush()
    second.emit({ type: "lost" })
    setClient(second)
    flush()
    second.emit({ type: "c" })
    stop()
    second.emit({ type: "lost" })
    expect(seen).toEqual(["a", "b", "c"])
    expect(first.listeners.size + second.listeners.size).toBe(0)
  })
})

describe("replyFromFeed", () => {
  const pair = (prompt: string, reply: string, at: string): Memory => ({
    id: `${prompt}-${at}`,
    timestamp: new Date(at),
    input: [{ type: "text", content: prompt }],
    output: reply ? [{ type: "text", content: reply }] : [],
  })

  it("reads the reply to the sent prompt from any page of the target feed", () => {
    const feed = {
      pages: [
        {
          items: [
            pair("other question", "newer, unrelated", "2026-10-23T10:05:00Z"),
          ],
        },
        {
          items: [
            pair("Summarize the plan", "older answer", "2026-10-23T09:00:00Z"),
            pair(
              "Summarize the plan",
              "The plan is ready.",
              "2026-10-23T10:00:00Z"
            ),
          ],
        },
      ],
    }
    expect(replyFromFeed(feed, " Summarize the plan ")).toBe(
      "The plan is ready."
    )
  })

  it("is null when no pair has the sent prompt, or it has no reply text", () => {
    expect(
      replyFromFeed(
        {
          pages: [
            {
              items: [
                pair("a", "first", "2026-10-23T09:00:00Z"),
                pair("b", "second", "2026-10-23T10:00:00Z"),
              ],
            },
          ],
        },
        "edited prompt"
      )
    ).toBeNull()
    expect(
      replyFromFeed(
        { pages: [{ items: [pair("go", "", "2026-10-23T10:00:00Z")] }] },
        "go"
      )
    ).toBeNull()
    expect(replyFromFeed(undefined, "go")).toBeNull()
  })
})

describe("simulator hooks", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    delete window.__dittoLiveActions
  })

  function provider() {
    let dispose!: () => void
    createRoot((d) => {
      dispose = d
      createLiveClientActions({
        driver: () => null,
        sessionReady: () => false,
        sendContext: () => {},
      })
    })
    return dispose
  }

  it("clears its hooks on unmount without erasing a newer provider's", () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const disposeOld = provider()
    const oldHandle = window.__dittoLiveActions?.handle
    expect(oldHandle).toBeTypeOf("function")
    const disposeNew = provider()
    const newHandle = window.__dittoLiveActions?.handle
    expect(newHandle).not.toBe(oldHandle)
    disposeOld()
    expect(window.__dittoLiveActions?.handle).toBe(newHandle)
    disposeNew()
    expect(window.__dittoLiveActions?.handle).toBeUndefined()
    expect(window.__dittoLiveActions?.context).toBeUndefined()
    expect(window.__dittoLiveActions?.providers).toBe(2)
  })
})

describe("session abort and lifecycle guards (TLA-ts)", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("does not open or focus an agent after sessionEnded aborts an in-flight refresh", async () => {
    let finishRefresh!: () => void
    let refreshed = false
    const { driver } = fakeDriver()
    driver.resolveAgent.mockImplementation((id) =>
      refreshed && id === RESEARCH.agentId ? RESEARCH : null
    )
    driver.refreshAgents.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishRefresh = () => {
            refreshed = true
            resolve()
          }
        })
    )

    let actions!: ReturnType<typeof createLiveClientActions>
    let dispose!: () => void
    createRoot((d) => {
      dispose = d
      actions = createLiveClientActions({
        driver: () => driver,
        sessionReady: () => true,
        sendContext: () => {},
      })
    })
    try {
      const replies: LiveClientActionResult[] = []
      actions.handle(
        {
          id: "open-after-end",
          action: {
            kind: "open_agent",
            agentId: RESEARCH.agentId,
            newChat: false,
          },
        },
        (r) => replies.push(r)
      )
      actions.handle(
        {
          id: "prompt-after-end",
          action: {
            kind: "prompt_agent",
            agentId: RESEARCH.agentId,
            text: "hello",
            awaitReply: false,
          },
        },
        (r) => replies.push(r)
      )
      await vi.advanceTimersByTimeAsync(0)

      actions.sessionEnded()
      finishRefresh()
      await vi.advanceTimersByTimeAsync(0)

      expect(driver.openAgent).not.toHaveBeenCalled()
      expect(driver.focusAgent).not.toHaveBeenCalled()
      expect(driver.submit).not.toHaveBeenCalled()
      expect(replies).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: "open-after-end",
            ok: false,
            error: "timeout",
          }),
          expect.objectContaining({
            id: "prompt-after-end",
            ok: false,
            error: "timeout",
          }),
        ])
      )
    } finally {
      dispose()
    }
  })

  it("aborts in-flight prompt submission when the provider disposes", async () => {
    let finishFocus!: (res: { ok: boolean; threadId: string }) => void
    const { driver } = fakeDriver()
    driver.focusAgent.mockImplementation(
      () =>
        new Promise<{ ok: boolean; threadId: string }>((resolve) => {
          finishFocus = resolve
        })
    )

    let actions!: ReturnType<typeof createLiveClientActions>
    let dispose!: () => void
    createRoot((d) => {
      dispose = d
      actions = createLiveClientActions({
        driver: () => driver,
        sessionReady: () => true,
        sendContext: () => {},
      })
    })
    actions.handle(
      {
        id: "prompt-dispose",
        action: {
          kind: "prompt_agent",
          agentId: null,
          text: "do not submit after unmount",
          awaitReply: false,
        },
      },
      () => {}
    )
    await vi.advanceTimersByTimeAsync(0)

    dispose()
    finishFocus({ ok: true, threadId: "thread-1" })
    await vi.advanceTimersByTimeAsync(0)

    expect(driver.submit).not.toHaveBeenCalled()
  })

  it("does not arm timers when wait() is called on an already-cancelled reply watcher", async () => {
    const watcher = createReplyWatcher({
      subscribe: () => () => {},
      isStreaming: () => true,
    })
    watcher.cancel()
    const outcome = await watcher.wait({ status: "queued", turnID: "t1" }, 5000)

    expect(outcome).toEqual({ text: "", status: "partial" })
    expect(vi.getTimerCount()).toBe(0)
  })
})
