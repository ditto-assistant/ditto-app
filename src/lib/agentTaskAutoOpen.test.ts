import { beforeEach, describe, expect, it } from "vitest"
import {
  resetAgentTaskAutoOpenSuppression,
  shouldAutoOpenAgentTasks,
  suppressNextAgentTaskAutoOpen,
} from "./agentTaskAutoOpen"

describe("agent task auto-open", () => {
  beforeEach(() => resetAgentTaskAutoOpenSuppression())

  it("opens Tasks for an ordinary 0 -> running transition", () => {
    expect(shouldAutoOpenAgentTasks(0, 1, 1_000)).toBe(true)
  })

  it("keeps an inline task on its current surface", () => {
    suppressNextAgentTaskAutoOpen(1_000)

    expect(shouldAutoOpenAgentTasks(0, 1, 1_001)).toBe(false)
    expect(shouldAutoOpenAgentTasks(0, 1, 1_002)).toBe(true)
  })

  it("expires suppression after a failed or stalled dispatch", () => {
    suppressNextAgentTaskAutoOpen(1_000, 50)

    expect(shouldAutoOpenAgentTasks(0, 1, 1_051)).toBe(true)
  })

  it("does not consume suppression before a running transition", () => {
    suppressNextAgentTaskAutoOpen(1_000)

    expect(shouldAutoOpenAgentTasks(0, 0, 1_001)).toBe(false)
    expect(shouldAutoOpenAgentTasks(0, 1, 1_002)).toBe(false)
  })
})
