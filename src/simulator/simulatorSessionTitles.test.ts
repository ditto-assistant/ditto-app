import { afterEach, describe, expect, it, vi } from "vitest"
import { simulatorSessions, updateSimulatorSession } from "./mockChatState"
import {
  persistSimulatorSessionTitle,
  restoreSimulatorSessionTitles,
} from "./simulatorSessionTitles"

afterEach(() => vi.unstubAllGlobals())

describe("explicit simulator title persistence", () => {
  it("persists the exact edited child and leaves every other seeded field unchanged on reload", () => {
    const saved = new Map<string, string>()
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    })
    const original = structuredClone(simulatorSessions)
    const id = "sim-agent-research-t1"
    const index = simulatorSessions.findIndex((session) => session.id === id)
    try {
      updateSimulatorSession(id, { title: "QA chat" })
      const reloaded = structuredClone(original)
      restoreSimulatorSessionTitles(reloaded)
      expect(reloaded).toEqual(
        original.map((session) =>
          session.id === id ? { ...session, title: "QA chat" } : session
        )
      )
      expect([...saved.values()].map((value) => JSON.parse(value))).toEqual([
        { [id]: "QA chat" },
      ])
      updateSimulatorSession("missing-id", { title: "Never saved" })
      expect([...saved.values()].map((value) => JSON.parse(value))).toEqual([
        { [id]: "QA chat" },
      ])
    } finally {
      simulatorSessions[index] = original[index]!
    }
  })

  it("ignores unknown IDs and invalid titles without adding or changing fixtures", () => {
    vi.stubGlobal("localStorage", {
      getItem: () =>
        JSON.stringify({ missing: "New", main: { title: "Wrong shape" } }),
    })
    const sessions = structuredClone(simulatorSessions)
    restoreSimulatorSessionTitles(sessions)
    expect(sessions).toEqual(simulatorSessions)
  })

  it("does not break the simulator when persistent storage is unavailable", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("storage unavailable")
      },
      setItem: () => {
        throw new Error("storage unavailable")
      },
    })
    expect(() =>
      persistSimulatorSessionTitle("sim-agent-research-t1", "QA chat")
    ).not.toThrow()
    const sessions = structuredClone(simulatorSessions)
    restoreSimulatorSessionTitles(sessions)
    expect(sessions).toEqual(simulatorSessions)
  })
})
