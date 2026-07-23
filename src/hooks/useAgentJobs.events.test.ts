import { describe, expect, it } from "vitest"
import { agentJobEventsQueryKey, agentJobEventsURL } from "./useAgentJobs"

describe("agent job event scope", () => {
  it("uses the explicit personal Main sentinel without a kg parameter", () => {
    expect(agentJobEventsQueryKey("personal-job", "", "user-1")).toEqual([
      "agent-job-events-infinite",
      "personal-job",
      "",
      "user-1",
    ])
    expect(agentJobEventsURL("user-1", "personal-job", 0, "")).toBe(
      "/api/v2/users/user-1/agent/jobs/personal-job/events"
    )
  })

  it("pins company event history to the canonical KG", () => {
    const kgID = "app_ditto-30c005_user-1"

    expect(agentJobEventsQueryKey("company-job", kgID, "user-1")).toEqual([
      "agent-job-events-infinite",
      "company-job",
      kgID,
      "user-1",
    ])
    expect(agentJobEventsURL("user-1", "company-job", 152262, kgID)).toBe(
      "/api/v2/users/user-1/agent/jobs/company-job/events?since=152262&kg=app_ditto-30c005_user-1"
    )
  })

  it("keeps identical job ids isolated when the active workspace changes", () => {
    expect(agentJobEventsQueryKey("same-job", "", "user-1")).not.toEqual(
      agentJobEventsQueryKey("same-job", "app_company_owner", "user-1")
    )
  })

  it("keeps identical job ids isolated between authenticated users", () => {
    expect(agentJobEventsQueryKey("same-job", "", "user-1")).not.toEqual(
      agentJobEventsQueryKey("same-job", "", "user-2")
    )
  })

  it("fails closed before constructing an event URL without a job id", () => {
    expect(() => agentJobEventsURL("user-1", undefined, 0, "")).toThrow(
      "jobId is required for agent job events"
    )
  })
})
