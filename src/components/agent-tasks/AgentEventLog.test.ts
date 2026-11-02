import { describe, expect, it } from "vitest"
import type { AgentJobEvent } from "@/api/agentJobs"
import {
  collapseAdjacentDuplicateActions,
  startupStepIndex,
} from "./AgentEventLog"

function event(
  id: number,
  eventType: string,
  label: string,
  content: string
): AgentJobEvent {
  return {
    id,
    jobId: "job-1",
    eventType,
    payload: { label, content },
    createdAt: `2026-09-23T23:13:${String(id).padStart(2, "0")}Z`,
  }
}

describe("collapseAdjacentDuplicateActions", () => {
  it("collapses a replayed tool start with a distinct event id", () => {
    const events = [
      event(1, "agent_action", "bash", '{"command":"pwd"}'),
      event(2, "agent_action", "bash", '{"command":"pwd"}'),
      event(3, "agent_observation", "bash", "/workspace"),
    ]

    expect(
      collapseAdjacentDuplicateActions(events).map((item) => item.id)
    ).toEqual([1, 3])
  })

  it("preserves an intentional repeat after its result", () => {
    const events = [
      event(1, "agent_action", "read", '{"path":"README.md"}'),
      event(2, "agent_observation", "read", "first"),
      event(3, "agent_action", "read", '{"path":"README.md"}'),
      event(4, "agent_observation", "read", "second"),
    ]

    expect(collapseAdjacentDuplicateActions(events)).toEqual(events)
  })

  it("preserves adjacent actions when either the tool or arguments differ", () => {
    const events = [
      event(1, "agent_action", "read", '{"path":"a.txt"}'),
      event(2, "agent_action", "read", '{"path":"b.txt"}'),
      event(3, "agent_action", "bash", '{"path":"b.txt"}'),
    ]

    expect(collapseAdjacentDuplicateActions(events)).toEqual(events)
  })
})

describe("startupStepIndex", () => {
  it("does not invent container or workspace progress while Cloud Run is pending", () => {
    expect(startupStepIndex("PENDING", null, [])).toBe(1)
  })

  it("advances only on provider and runner signals", () => {
    expect(startupStepIndex("RUNNING", null, [])).toBe(2)
    expect(
      startupStepIndex("PENDING", null, [
        {
          ...event(4, "startup_phase", "", ""),
          payload: { phase: "preparing_workspace" },
        },
      ])
    ).toBe(3)
    expect(startupStepIndex("PENDING", "2026-09-24T22:44:48Z", [])).toBe(5)
  })
})
