import { render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import { AutomationSchema } from "@/api/automations"
import { AutomationSettings } from "./AutomationSettings"

vi.mock("@/hooks/usePlanCost")

const automation = (over: Record<string, unknown> = {}) =>
  AutomationSchema.parse({
    id: "a1",
    userId: "user-1",
    name: "Morning brief",
    enabled: true,
    status: "active",
    triggerType: "cron",
    cronExpr: "0 9 * * *",
    timezone: "UTC",
    executionMode: "agentic",
    allowedTools: [],
    autoApproveTools: [],
    createdAt: "2026-12-10T00:00:00Z",
    updatedAt: "2026-12-10T00:00:00Z",
    ...over,
  })
const value = (label: string) =>
  screen.getByText(label).nextSibling?.textContent

describe("a schedule's More settings", () => {
  it("says each run's limits in words", () => {
    render(() => (
      <AutomationSettings
        automation={automation({
          timeoutSeconds: 300,
          maxToolCalls: 25,
          maxTurns: 8,
          concurrencyPolicy: "allow",
          autoApproveTools: ["search_web"],
        })}
      />
    ))
    expect(value("If the last run isn't finished")).toBe(
      "start the next one anyway"
    )
    expect(value("Time limit per run")).toBe("5 min")
    expect(value("Most tool calls per run")).toBe("25")
    expect(value("Most AI turns per run")).toBe("8")
    expect(value("Cost limit per run")).toBe("no limit")
    expect(value("Tools it can use")).toBe("all")
    expect(value("Tools it can use without asking")).toBe("search_web")
    expect(value("Pauses itself after")).toBe(
      "5 failed runs in a row, over at least 6 hours"
    )
    expect(screen.queryByText("Failed runs in a row now")).toBeNull()
  })

  it("keeps the seconds of a time limit that isn't whole minutes", () => {
    render(() => (
      <AutomationSettings
        automation={automation({
          timeoutSeconds: 90,
          disableOnFailureCount: 1,
          consecutiveFailures: 1,
        })}
      />
    ))
    expect(value("Time limit per run")).toBe("90 sec")
    expect(value("Pauses itself after")).toBe("1 failed run")
    expect(value("Failed runs in a row now")).toBe("1")
  })
})
