import { clearInbox, removeCompany } from "./helpers";
import { developerPersonalRoutes } from "./org-owner";
import type { Scenario } from "./types";

/** Pat has never joined or created an organization. */
export const personal: Scenario = {
  name: "personal",
  label: "Personal, no orgs",
  description:
    "Only the personal workspace: two personal endpoints, personal Dittos, personal provider keys, no organizations and an empty inbox.",
  qa: {
    workspace: { admin: { kind: "personal" }, developer: { kind: "personal" } },
    routes: {
      admin: ["/", "/inbox", "/spend"],
      developer: developerPersonalRoutes,
    },
  },
  build: (state) => {
    // removeCompany mutates state.companies, so iterate over a filtered copy.
    for (const company of state.companies.filter((c) => c.kind !== "personal")) {
      removeCompany(state, company.id as string);
    }
    clearInbox(state);
    state.joinOptions.splice(0);
    state.entitlements.entitlements = state.entitlements.entitlements.map((e) =>
      e.resource === "company" ? { ...e, used: 0 } : e,
    );
    return state;
  },
};
