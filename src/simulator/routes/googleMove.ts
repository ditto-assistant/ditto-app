/**
 * Workflows and agents on older Google connections, and moving one to the one Google
 * sign-in. Nothing here is saved: the move answers with a draft, which the app
 * tries (recipeRehearsals.ts) and then saves with the ordinary PATCH.
 */
import type { OlderGoogleAgent, OlderGoogleUse } from "@/api/googleMove"
import { reply, route, type SimulatorRoute } from "./router"

const USER = "/api/v2/users/:userId"

let uses: OlderGoogleUse[] = []
let agents: OlderGoogleAgent[] = []

/** Set which workflows still use an older Google connection. */
export function setSimulatorOlderGoogleUses(next: OlderGoogleUse[]) {
  uses = next
}

/** Set which agents still name older Google tools. */
export function setSimulatorOlderGoogleAgents(next: OlderGoogleAgent[]) {
  agents = next
}

export const googleMoveRoutes: SimulatorRoute[] = [
  route("GET", `${USER}/google-connections/uses`, () =>
    reply({ uses, agents })
  ),
  route("POST", `${USER}/agents/:agentId/google-move`, ({ params }) => {
    agents = agents.filter((agent) => agent.id !== params.agentId)
    return reply({ renamed: [], left: [] })
  }),
  route("POST", `${USER}/recipes/:recipeId/google-move`, ({ params }) => {
    const use = uses.find((candidate) => candidate.id === params.recipeId)
    if (!use)
      return reply(
        {
          code: "google_move_not_needed",
          error: "This workflow doesn't use an older Google connection.",
          status: 409,
        },
        409
      )
    const tools = use.tools.map((tool) =>
      tool.replace(/^google\w+__|^gmail__/, "googlesuper__")
    )
    return reply({
      updatedAt: new Date().toISOString(),
      rewritten: false,
      renamed: use.tools.map((from, i) => ({ from, to: tools[i] })),
      spec: {
        name: use.name,
        steps: [
          { name: "Read", kind: "agentic", goal: "Read.", allowedTools: tools },
        ],
      },
    })
  }),
]
