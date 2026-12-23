import { describe, expect, it } from "vitest"
import { resolveDispatchedRunId } from "./dispatchedRunId"

describe("resolveDispatchedRunId", () => {
  it("prefers the typed column over the event payload", () => {
    expect(
      resolveDispatchedRunId("run-typed", [
        {
          eventType: "recipe_dispatched",
          payload: { recipe_run_id: "run-from-event" },
        },
      ])
    ).toBe("run-typed")
  })

  // Runs recorded before the column existed must still resolve, or their detail
  // view becomes a dead end showing only "Dispatched recipe run <id>".
  it("falls back to the event payload for older runs", () => {
    expect(
      resolveDispatchedRunId(undefined, [
        { eventType: "recipe_dispatched", payload: { recipe_run_id: "run-9" } },
      ])
    ).toBe("run-9")
  })

  it("is null for a run that dispatched nothing", () => {
    expect(
      resolveDispatchedRunId(undefined, [{ eventType: "run_started" }])
    ).toBeNull()
  })

  // Event payloads are unenforced shapes; a malformed one must not throw.
  it("tolerates a dispatch event with no usable payload", () => {
    expect(
      resolveDispatchedRunId(undefined, [
        { eventType: "recipe_dispatched", payload: { unexpected: true } },
      ])
    ).toBeNull()
    expect(
      resolveDispatchedRunId(undefined, [{ eventType: "recipe_dispatched" }])
    ).toBeNull()
  })
})
