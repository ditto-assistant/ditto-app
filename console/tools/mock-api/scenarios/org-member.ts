import { setCallerRole } from "./helpers";
import { adminOrgRoutes, developerPersonalRoutes, dittosRoute, OMNI } from "./org-owner";
import type { Scenario } from "./types";

/** Pat is a plain member of Omni Aura: read-only gates everywhere an owner would manage. */
export const orgMember: Scenario = {
  name: "org-member",
  label: "Org member",
  description:
    "Pat is a member (not owner or admin) of Omni Aura and Klyro Labs. Management controls should be hidden or disabled and mutations rejected with 403.",
  qa: {
    workspace: { admin: { kind: "company", companyId: OMNI }, developer: { kind: "personal" } },
    dittosRoute: dittosRoute(OMNI),
    routes: {
      admin: adminOrgRoutes(OMNI),
      developer: [
        ...developerPersonalRoutes,
        `/endpoints?company=${OMNI}`,
        // The read-only path: a member sees what the endpoint may call and no
        // control that would change it.
        "/endpoints/__first_org_endpoint__?tab=tools",
        "/endpoints/__first_org_endpoint__?tab=access",
        `/keys?company=${OMNI}`,
        // The read-only path: a member sees the organization's connections and
        // no control that would change them.
        `/mcp?company=${OMNI}`,
        // A member's own (empty) queue: the organization's is manager-only, and
        // asking for it answers 403.
        "/approvals",
      ],
    },
  },
  build: (state) => {
    setCallerRole(state, OMNI, "member");
    return state;
  },
};
