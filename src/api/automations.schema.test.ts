import { describe, expect, it } from "vitest"
import { ProposedActionSchema } from "./automations"

const action = {
  id: "action-1",
  runId: "run-1",
  automationId: "automation-1",
  userId: "automation-user",
  toolName: "googledrive__download_file",
  createdAt: "2026-09-27T14:03:57Z",
}

describe("ProposedActionSchema", () => {
  // The backend stores 'failed' for an auto-applied call that errored (and,
  // with backend#2954, for an approved call the app refused) and 'applying'
  // while an Apply is in flight. Without them the whole run detail was rejected.
  it("accepts every status automation_proposed_actions can hold", () => {
    for (const status of [
      "pending",
      "applying",
      "applied",
      "rejected",
      "expired",
      "failed",
    ]) {
      expect(
        ProposedActionSchema.safeParse({ ...action, status }).success
      ).toBe(true)
    }
  })
})
