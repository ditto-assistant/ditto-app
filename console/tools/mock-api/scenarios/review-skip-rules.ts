import { orgOwner } from "./org-owner";
import type { Scenario } from "./types";

/** Pending backend PR #3536; ordinary scenarios continue to model backend main. */
export const reviewSkipRules: Scenario = {
  name: "review-skip-rules",
  label: "Review PR skip rules",
  description: "Repository skip-rule controls on a backend that supports them.",
  qa: {
    workspace: { admin: { kind: "personal" }, developer: { kind: "personal" } },
    routes: { admin: ["/"], developer: ["/review", "/review/repositories/rv-repo-console-web"] },
  },
  build(base) {
    const state = orgOwner.build(base);
    state.reviewFeatures.skipRules = true;
    return state;
  },
};
