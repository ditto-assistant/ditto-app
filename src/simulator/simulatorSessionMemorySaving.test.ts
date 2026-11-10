import { afterEach, describe, expect, it } from "vitest"
import type { Session } from "@/api/sessions"
import {
  persistSimulatorSessionMemorySaving,
  restoreSimulatorSessionMemorySaving,
} from "./simulatorSessionMemorySaving"

const session = (id: string, memorySaving?: boolean) =>
  ({ id, type: "external", memorySaving }) as unknown as Session

describe("simulator memory-saving persistence", () => {
  afterEach(() => localStorage.clear())

  it("restores the tester's choice over the seeded value after a reinit", () => {
    persistSimulatorSessionMemorySaving("external:telegram-a", false)
    const reloaded = [
      session("external:telegram-a", true),
      session("external:slack-b"),
    ]
    restoreSimulatorSessionMemorySaving(reloaded)
    expect(reloaded[0]?.memorySaving).toBe(false)
    expect(reloaded[1]?.memorySaving).toBeUndefined()
  })

  it("ignores malformed storage", () => {
    localStorage.setItem(
      "ditto-simulator-session-memory-saving",
      '{"external:telegram-a":"nope"}'
    )
    const sessions = [session("external:telegram-a", true)]
    restoreSimulatorSessionMemorySaving(sessions)
    expect(sessions[0]?.memorySaving).toBe(true)
  })
})
