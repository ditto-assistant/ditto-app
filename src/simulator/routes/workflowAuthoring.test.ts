import { describe, expect, it } from "vitest"
import { agentRecipeRoutes } from "./agentsRecipes"
import { createRouter } from "./router"

describe("workflow authoring simulator boundaries", () => {
  const route = createRouter(agentRecipeRoutes)

  it("handles the ledger read rather than falling through to a real API", () => {
    expect(
      route(
        "/api/v2/users/simulator/chat-cards/workflow-authoring%3Aexample/status",
        "GET",
        undefined
      )
    ).toMatchObject({ handled: true, status: 200, body: { status: "pending" } })
  })

  it("requires a paired backend for transactional authoring acceptance", () => {
    expect(
      route(
        "/api/v2/users/simulator/workflow-authoring/example/decision",
        "POST",
        {
          choice: "apply",
        }
      )
    ).toMatchObject({ handled: true, status: 501 })
  })

  it("does not let the old status route fabricate an authoring receipt", () => {
    expect(
      route(
        "/api/v2/users/simulator/chat-cards/workflow-authoring%3Aexample/status",
        "POST",
        { status: "applied", recipeId: "not-committed" }
      )
    ).toMatchObject({ handled: true, status: 409 })
  })
})
