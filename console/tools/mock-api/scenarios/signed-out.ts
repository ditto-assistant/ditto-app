import type { Scenario } from "./types";

/** No session: the login screen renders until a stub sign-in POSTs a session. */
export const signedOut: Scenario = {
  name: "signed-out",
  label: "Signed out",
  description:
    "GET /api/v5/auth/session answers 401 until the login screen posts a session; then the org-owner world appears.",
  qa: {
    workspace: { admin: { kind: "personal" }, developer: { kind: "personal" } },
    routes: { admin: ["/"], developer: ["/"] },
    expectsLogin: true,
  },
  build: (state) => {
    state.signedIn = false;
    return state;
  },
};
