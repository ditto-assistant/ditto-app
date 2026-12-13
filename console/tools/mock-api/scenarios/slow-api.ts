import { orgOwner } from "./org-owner";
import type { Scenario } from "./types";

/** The org-owner world behind 1.5 s of latency per request, for loading states. */
export const slowAPI: Scenario = {
  name: "slow-api",
  label: "Slow API",
  description:
    "Org-owner data with 1500 ms added to every response so skeletons, spinners and optimistic UI can be inspected. Override with window.__sim.setLatency(ms).",
  latencyMs: 1500,
  qa: {
    workspace: orgOwner.qa.workspace,
    routes: {
      admin: orgOwner.qa.routes.admin.slice(0, 3),
      developer: orgOwner.qa.routes.developer.slice(0, 3),
    },
    expectsSlow: true,
  },
  build: orgOwner.build,
};
