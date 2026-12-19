import { clearInbox, removeCompany } from "./helpers";
import type { Scenario } from "./types";

/**
 * A fresh signup on the developer site: no organizations, no Router endpoint,
 * no MCP key, claimed agent, GitHub connection or Ditto Code installation, and an onboarding profile with no row yet but
 * an open new-account credit offer. The developer home opens on setup.
 */
export const newDeveloper: Scenario = {
  name: "new-developer",
  label: "New developer",
  description:
    "A fresh personal account: no endpoints, keys or agents, and first-run setup not started. The developer home shows Get started with the credit offer.",
  qa: {
    workspace: { admin: { kind: "personal" }, developer: { kind: "personal" } },
    routes: {
      admin: ["/"],
      developer: ["/", "/get-started", "/endpoints", "/agents"],
    },
  },
  build: (state) => {
    for (const company of state.companies.filter((c) => c.kind !== "personal")) {
      removeCompany(state, company.id as string);
    }
    clearInbox(state);
    state.joinOptions.splice(0);
    for (const endpoint of state.endpoints.splice(0)) {
      delete state.endpointKeys[endpoint.id];
      delete state.endpointAccess[endpoint.id];
      delete state.sessions[endpoint.id];
      delete state.traces[endpoint.id];
      delete state.modelsSeen[endpoint.id];
      delete state.savings[endpoint.id];
    }
    state.personalKeys.splice(0);
    state.mcpKeys.splice(0);
    state.agentAccounts.splice(0);
    state.reviewGithubConnected = false;
    state.reviewGithubInstalled = false;
    state.reviewRepositories.splice(0);
    state.reviewRuns.splice(0);
    state.reviewAbandonedRepairs.splice(0);
    state.entitlements.entitlements = state.entitlements.entitlements.map((e) =>
      e.resource === "company" || e.resource === "inference_endpoint" ? { ...e, used: 0 } : e,
    );
    state.onboardingProfile.credits.eligible = true;
    state.onboardingProfile.credits.eligibleUntil = new Date(
      Date.parse(state.nowISO()) + 14 * 86_400_000,
    ).toISOString();
    return state;
  },
};
