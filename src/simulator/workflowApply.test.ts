import { describe, expect, it } from "vitest"
import { handleSimulatorRoutes } from "./routes"
import { simulatorAutomationList } from "./routes/agentsAutomations"
import { SIMULATOR_USER_ID } from "./simulatorConfig"
import {
  applySimulatorWorkflow,
  type SimulatorWorkflowDefinition,
} from "./workflowApply"

const definition: SimulatorWorkflowDefinition = {
  slug: "apply-test-watch",
  name: "Apply test watch",
  schedule: { cron: "0 9 * * 1", timezone: "UTC" },
  steps: [{ key: "gather", name: "Gather", kind: "script", script: "1" }],
}

const scheduleRow = (recipeId: string) =>
  simulatorAutomationList().find((row) => row.recipeId === recipeId)

describe("applySimulatorWorkflow schedules", () => {
  it("recreates a schedule deleted in Settings on the next apply", () => {
    const created = applySimulatorWorkflow(definition)
    expect(created.action).toBe("create")
    const row = scheduleRow(created.workflowId)
    expect(row?.cronExpr).toBe("0 9 * * 1")

    expect(applySimulatorWorkflow(definition).action).toBe("unchanged")

    const deleted = handleSimulatorRoutes(
      `/api/v2/users/${SIMULATOR_USER_ID}/automations/${row!.id}`,
      "DELETE",
      undefined
    )
    expect(deleted?.status).toBe(200)
    expect(scheduleRow(created.workflowId)).toBeUndefined()

    const reapplied = applySimulatorWorkflow(definition)
    expect(reapplied.action).toBe("update")
    expect(reapplied.changes).toEqual(["schedule"])
    expect(scheduleRow(created.workflowId)?.cronExpr).toBe("0 9 * * 1")
  })
})
