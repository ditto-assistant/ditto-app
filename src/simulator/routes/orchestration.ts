import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { failure, route, type SimulatorRoute } from "./router"

// Keep the default-off pilot discovery local. Scenarios can override this
// response to exercise the opt-in; the simulator never grants real credits.
export const orchestrationRoutes: SimulatorRoute[] = [
  route("GET", "/api/v2/users/:userId/orchestration", ({ params }) =>
    params.userId === SIMULATOR_USER_ID
      ? {
          enabled: false,
          ready: false,
          mercury: "inception/mercury-3",
          jev: "typesafe/jev-1.13",
          availabilityNotice: "Fast tools is off in this simulator scenario.",
          reason: "pilot_unavailable",
          canCreatePreviewCredits: false,
        }
      : failure(403, "This simulator account cannot access another user")
  ),
  route("POST", "/api/v2/users/:userId/orchestration/preview-credits", () =>
    failure(403, "Preview credit grants are unavailable in the simulator")
  ),
]
