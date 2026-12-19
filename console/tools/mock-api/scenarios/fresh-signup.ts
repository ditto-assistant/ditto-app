import { newDeveloper } from "./new-developer";
import type { Scenario } from "./types";

/**
 * The very first visit of a brand-new account: the `new-developer` world before
 * the account has accepted the Terms of Service or given AI processing consent.
 * The developer console opens on the same Terms the Ditto app shows.
 */
export const freshSignup: Scenario = {
  name: "fresh-signup",
  label: "Fresh signup",
  description:
    "A brand-new account that has not accepted the Terms of Service yet. The developer console opens on the Terms, then on Get started.",
  qa: {
    workspace: { admin: { kind: "personal" }, developer: { kind: "personal" } },
    routes: {
      admin: ["/"],
      developer: ["/", "/get-started"],
    },
    gate: { developer: "terms" },
  },
  build: (state) => {
    newDeveloper.build(state);
    // Only the active account is new; the browser's other account accepted long ago.
    delete state.termsAccepted[state.user.userID];
    state.acknowledgements[state.user.userID] = {};
    return state;
  },
};
