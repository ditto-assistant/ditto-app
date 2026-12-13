import { orgOwner } from "./org-owner";
import type { Scenario } from "./types";

/** Shell requests succeed; every data request answers 503, for error states. */
export const errorAPI: Scenario = {
  name: "error-api",
  label: "Error API",
  description:
    "Session, features, entitlements and the company list load; everything else answers 503 so every panel shows its error state and retry. Override with window.__sim.setFail('off').",
  fail: "data",
  qa: {
    workspace: orgOwner.qa.workspace,
    routes: orgOwner.qa.routes,
    expectsErrors: true,
  },
  build: orgOwner.build,
};
