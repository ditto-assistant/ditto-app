/**
 * Workflows on older Google connections, and moving one to the one Google
 * sign-in. Nothing here is saved: the move answers with a draft, which the app
 * tries (recipeRehearsals.ts) and then saves with the ordinary PATCH.
 */
import type { OlderGoogleUse } from "@/api/googleMove"
import { reply, route, type SimulatorRoute } from "./router"

const USER = "/api/v2/users/:userId"

let uses: OlderGoogleUse[] = []

/** Set which workflows still use an older Google connection. */
export function setSimulatorOlderGoogleUses(next: OlderGoogleUse[]) {
  uses = next
}

export const googleMoveRoutes: SimulatorRoute[] = [
  route("GET", `${USER}/google-connections/uses`, () => reply({ uses })),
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
