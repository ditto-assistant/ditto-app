import { QueryClient } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { mainSurface, setMainSurface } from "@/hooks/useHomeScreen"
import {
  clearPendingAgentThread,
  pendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import { chatSidebarCountsUrl, chatSidebarListUrl } from "@/api/chatSidebar"
import {
  installSimulatorControls,
  isPickerSearchQueryKey,
  isRecentSidebarQueryKey,
  pickerSearchFirstPageMatcher,
  RECENT_CHAT_SIDEBAR_FIRST_PAGE,
} from "./simulatorControls"
import { SIMULATOR_USER_ID } from "./simulatorConfig"

const scenarioMocks = vi.hoisted(() => ({ installed: null as unknown }))
vi.mock("./scenarioSim", () => ({
  getDittoScenarioSim: () => scenarioMocks.installed,
}))

describe("query-state diagnostic item counts", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    delete window.__dittoSimulator
  })
  it.each([
    [{ pages: [{ items: [] }] }, 0],
    [{ pages: [{ items: [1, 2] }, { items: [3] }] }, 3],
    [{ pages: [{ agents: [1] }] }, undefined],
    [{ pages: [{ items: [1] }, { agents: [2] }] }, undefined],
    [{ pages: [] }, undefined],
    [{ unrelated: [] }, undefined],
  ])("reports only complete recognized item counts (%#)", (data, expected) => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const client = new QueryClient()
    client.setQueryData<unknown>(["diagnostic-item-count"], data)
    try {
      installSimulatorControls(
        { setActiveThreadId: vi.fn() } as unknown as Parameters<
          typeof installSimulatorControls
        >[0],
        client
      )
      const state = window
        .__dittoSimulator!.queryStates()
        .find((query) => query.queryKey[0] === "diagnostic-item-count")
      expect(state?.hasData).toBe(true)
      expect(state?.itemCount).toBe(expected)
    } finally {
      client.clear()
    }
  })
})

describe("first-use scenario actions", () => {
  it("waits for a newly created run's ready promise before invoking its action", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    let resolveReady!: () => void
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve
    })
    const action = vi.fn(async () => "done")
    scenarioMocks.installed = {
      runId: "first",
      sim: {
        getRun: () => undefined,
        createRun: () => ({ ready, action }),
        defaultScenario: "agent-chat-live",
      },
    }
    const client = new QueryClient()
    installSimulatorControls(
      { setActiveThreadId: vi.fn() } as unknown as Parameters<
        typeof installSimulatorControls
      >[0],
      client
    )
    const result = window.__dittoSimulator!.runScenarioAction("action", {})
    await Promise.resolve()
    expect(action).not.toHaveBeenCalled()
    resolveReady()
    expect(await result).toBe("done")
    expect(action).toHaveBeenCalledTimes(1)
    client.clear()
  })
  afterEach(() => {
    scenarioMocks.installed = null
    vi.unstubAllEnvs()
    delete window.__dittoSimulator
  })
  it("creates the installed engine's missing run before invoking an action", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const action = vi.fn(async () => "done")
    const createRun = vi.fn(() => ({ action }))
    scenarioMocks.installed = {
      runId: "first",
      sim: {
        getRun: () => undefined,
        createRun,
        defaultScenario: "agent-chat-live",
      },
    }
    const queryClient = new QueryClient()
    installSimulatorControls(
      { setActiveThreadId: vi.fn() } as unknown as Parameters<
        typeof installSimulatorControls
      >[0],
      queryClient
    )
    expect(
      await window.__dittoSimulator!.runScenarioAction("test-action", { x: 1 })
    ).toBe("done")
    expect(createRun).toHaveBeenCalledWith("first", "agent-chat-live")
    expect(action).toHaveBeenCalledWith("test-action", { x: 1 })
    queryClient.clear()
  })
})

describe("explicit simulator navigation after ordinary launch", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    clearPendingAgentThread()
    delete window.__dittoSimulator
  })

  it.each(["main", "thread", "directory"])(
    "clears the pending launch target when opening %s",
    (destination) => {
      vi.stubEnv("VITE_SIMULATOR", "true")
      startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
      setMainSurface("new-chat")
      flush()
      const setActiveThreadId = vi.fn()
      const queryClient = new QueryClient()
      installSimulatorControls(
        { setActiveThreadId } as unknown as Parameters<
          typeof installSimulatorControls
        >[0],
        queryClient
      )
      if (destination === "main") window.__dittoSimulator!.openMainThread()
      else if (destination === "thread")
        window.__dittoSimulator!.openThread("main")
      else window.__dittoSimulator!.openNewChat()
      flush()
      expect(pendingAgentThread()).toBeNull()
      expect(mainSurface()).toBe(
        destination === "directory" ? "new-chat" : "chat"
      )
      expect(setActiveThreadId.mock.calls[0]?.[0]).toBeNull()
      queryClient.clear()
    }
  )
})

describe("sessions reset targeting", () => {
  it("targets the picker search first page without capturing other scopes, lanes or pages", () => {
    for (const kgID of ["", "app_sim_owner"]) {
      const key = ["sessions", kgID, SIMULATOR_USER_ID, "search", "founder"]
      expect(isPickerSearchQueryKey(key)).toBe(true)
      const matcher = pickerSearchFirstPageMatcher(key)
      const options = { kgID, q: "founder", limit: 50, pinnedLimit: 10 }
      expect(matcher.test(chatSidebarListUrl(SIMULATOR_USER_ID, options))).toBe(
        true
      )
      for (const delta of [
        { q: "other" },
        { q: "" },
        { kgID: "another-scope" },
        { cursor: "next" },
        { agentCursor: "next" },
        { pinnedCursor: "next" },
        { view: "agents" as const },
      ])
        expect(
          matcher.test(
            chatSidebarListUrl(SIMULATOR_USER_ID, { ...options, ...delta })
          )
        ).toBe(false)
    }
    expect(
      isPickerSearchQueryKey(["sessions", "", SIMULATOR_USER_ID, "recent", ""])
    ).toBe(false)
    expect(() =>
      pickerSearchFirstPageMatcher(["sessions", "archived", SIMULATOR_USER_ID])
    ).toThrow("Not a picker search key")
  })

  it("selects only the recent sidebar lane key", () => {
    expect(
      isRecentSidebarQueryKey(["sessions", "", SIMULATOR_USER_ID, "recent", ""])
    ).toBe(true)
    for (const lane of ["pinned", "unread", "counts"]) {
      expect(
        isRecentSidebarQueryKey(["sessions", "", SIMULATOR_USER_ID, lane, ""])
      ).toBe(false)
    }
    expect(
      isRecentSidebarQueryKey([
        "sessions",
        "",
        SIMULATOR_USER_ID,
        "search",
        "a",
      ])
    ).toBe(false)
    expect(
      isRecentSidebarQueryKey(["sessions", "archived", SIMULATOR_USER_ID])
    ).toBe(false)
  })

  it("overrides the recent chat-sidebar first page and no other lane", () => {
    const uid = SIMULATOR_USER_ID
    for (const kgID of ["", "app_sim_owner"]) {
      expect(
        RECENT_CHAT_SIDEBAR_FIRST_PAGE.test(
          chatSidebarListUrl(uid, { kgID, limit: 50, pinnedLimit: 1 })
        )
      ).toBe(true)
      const others = [
        chatSidebarListUrl(uid, { kgID, limit: 1, pinnedLimit: 10 }),
        chatSidebarListUrl(uid, {
          kgID,
          limit: 50,
          pinnedLimit: 1,
          cursor: "next",
        }),
        chatSidebarListUrl(uid, { kgID, q: "a", limit: 50, pinnedLimit: 10 }),
        chatSidebarCountsUrl(uid, kgID),
        `/api/v3/users/${uid}/sessions?status=active&limit=50`,
      ]
      for (const url of others) {
        expect(RECENT_CHAT_SIDEBAR_FIRST_PAGE.test(url)).toBe(false)
      }
    }
  })
})

describe("usage fixture cache refresh", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    delete window.__dittoSimulator
  })
  it("refreshes inactive fresh resource billing on fixture setup and cleanup", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const client = new QueryClient()
    let billingModel = "flexible_credits"
    const queryFn = vi.fn(async () => ({ billingModel }))
    const key = ["billingResources", "", SIMULATOR_USER_ID]
    await client.fetchQuery({ queryKey: key, queryFn, staleTime: Infinity })
    installSimulatorControls(
      { setActiveThreadId: vi.fn() } as unknown as Parameters<
        typeof installSimulatorControls
      >[0],
      client
    )
    billingModel = "legacy"
    await window.__dittoSimulator!.refetchUsage()
    expect(client.getQueryData(key)).toEqual({ billingModel: "legacy" })
    billingModel = "flexible_credits"
    await window.__dittoSimulator!.refetchUsage()
    expect(client.getQueryData(key)).toEqual({
      billingModel: "flexible_credits",
    })
    expect(queryFn).toHaveBeenCalledTimes(3)
    client.clear()
  })
})
