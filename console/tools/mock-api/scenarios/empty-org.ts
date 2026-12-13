import { addEmptyCompany, clearInbox, removeCompany } from "./helpers";
import { adminOrgRoutes, developerPersonalRoutes } from "./org-owner";
import type { Scenario } from "./types";

export const BLANK = "5f1c9e1e-0d3b-4c58-8b3d-6c1a1a0f00ee";

/** A freshly created organization with nothing in it yet. */
export const emptyOrg: Scenario = {
  name: "empty-org",
  label: "Empty org",
  description:
    "Pat just created Blank Co: one member, no invites, no Dittos, no endpoints, no provider keys, zero credits. Every list renders its empty state.",
  qa: {
    workspace: {
      admin: { kind: "company", companyId: BLANK },
      developer: { kind: "company", companyId: BLANK },
    },
    routes: {
      admin: adminOrgRoutes(BLANK),
      developer: [
        ...developerPersonalRoutes,
        `/endpoints?company=${BLANK}`,
        `/keys?company=${BLANK}`,
        `/credits?company=${BLANK}`,
      ],
    },
  },
  build: (state) => {
    // removeCompany mutates state.companies, so iterate over a filtered copy.
    for (const company of state.companies.filter((c) => c.kind !== "personal")) {
      removeCompany(state, company.id as string);
    }
    clearInbox(state);
    // Empty means empty: no Ditto Review repositories or runs in any workspace.
    state.reviewRepositories.splice(0);
    state.reviewRuns.splice(0);
    state.reviewAbandonedRepairs.splice(0);
    addEmptyCompany(state, { id: BLANK, slug: "blank-co", name: "Blank Co" });
    return state;
  },
};
