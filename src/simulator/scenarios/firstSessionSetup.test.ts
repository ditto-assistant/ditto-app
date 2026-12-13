import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Memory } from "@/types/memory"

const setSearch = (search: string) => {
  window.sessionStorage.clear()
  window.history.replaceState(null, "", `/${search}`)
}

// The scenario is read once per module load, so each case loads fresh.
const load = async (search: string) => {
  setSearch(search)
  vi.resetModules()
  const setup = await import("./firstSessionSetup")
  const chat = await import("../mockChatState")
  const main = (): Memory[] =>
    chat.listSimulatorConversations("main", new URLSearchParams("limit=20"))
      .items
  return { setup, main }
}

describe("first-session setup fixture", () => {
  beforeEach(() => setSearch(""))
  afterEach(() => {
    setSearch("")
    vi.useRealTimers()
    vi.resetModules()
  })

  it("writes the encryption offer into Main once, as the backend's scripted card", async () => {
    const { setup, main } = await load("?scenario=empty")
    expect(setup.deliverSimulatorSetupCard("onboarding.encryption_offer")).toBe(
      true
    )
    expect(setup.deliverSimulatorSetupCard("onboarding.encryption_offer")).toBe(
      false
    )
    const pairs = main()
    expect(pairs).toHaveLength(1)
    const [pair] = pairs
    expect(pair.messageOrigin).toBe("system_notification")
    expect(pair.input?.[0]?.content).toBe("Set up memory encryption")
    expect(pair.output?.map((part) => part.type)).toEqual([
      "text",
      "ditto_card",
    ])
    expect(JSON.parse(pair.output?.[1]?.content ?? "{}")).toEqual({
      kind: "encryption_setup",
    })
  })

  it("answers a new Gmail connection in Main after the simulated inbox pass", async () => {
    vi.useFakeTimers()
    const { setup, main } = await load("?scenario=empty")
    setup.scheduleSimulatorAppConnectedReply("gmail")
    setup.scheduleSimulatorAppConnectedReply("gmail")
    expect(main()).toHaveLength(0)
    vi.advanceTimersByTime(setup.SIMULATED_INBOX_SCAN_MS)
    const pairs = main()
    expect(pairs).toHaveLength(1)
    expect(pairs[0].messageOrigin).toBe("app_connected")
    expect(pairs[0].input?.[0]?.content).toMatch(/^Connected Gmail · /)
  })

  it("drops a Gmail reply still pending when setup is reset", async () => {
    vi.useFakeTimers()
    const { setup, main } = await load("?scenario=empty")
    setup.scheduleSimulatorAppConnectedReply("gmail")
    setup.resetSimulatorFirstSessionSetup()
    vi.advanceTimersByTime(setup.SIMULATED_INBOX_SCAN_MS)
    expect(main()).toHaveLength(0)
    setup.scheduleSimulatorAppConnectedReply("gmail")
    vi.advanceTimersByTime(setup.SIMULATED_INBOX_SCAN_MS)
    expect(main()).toHaveLength(1)
  })

  it("sends no Gmail reply while app-connected replies are off", async () => {
    vi.useFakeTimers()
    const { setup, main } = await load("?scenario=empty")
    setup.setSimulatorAppConnectedReplies(false)
    setup.scheduleSimulatorAppConnectedReply("gmail")
    vi.advanceTimersByTime(setup.SIMULATED_INBOX_SCAN_MS)
    expect(main()).toHaveLength(0)
    setup.resetSimulatorFirstSessionSetup()
    setup.scheduleSimulatorAppConnectedReply("gmail")
    vi.advanceTimersByTime(setup.SIMULATED_INBOX_SCAN_MS)
    expect(main()).toHaveLength(1)
  })

  it("turning replies off drops a Gmail reply already pending", async () => {
    vi.useFakeTimers()
    const { setup, main } = await load("?scenario=empty")
    setup.scheduleSimulatorAppConnectedReply("gmail")
    setup.setSimulatorAppConnectedReplies(false)
    vi.advanceTimersByTime(setup.SIMULATED_INBOX_SCAN_MS)
    expect(main()).toHaveLength(0)
  })

  it("leaves the established account's Main alone", async () => {
    vi.useFakeTimers()
    const { setup, main } = await load("")
    const before = main().length
    expect(setup.deliverSimulatorSetupCard("onboarding.encryption_offer")).toBe(
      false
    )
    setup.scheduleSimulatorAppConnectedReply("gmail")
    vi.advanceTimersByTime(setup.SIMULATED_INBOX_SCAN_MS)
    expect(main()).toHaveLength(before)
  })
})
