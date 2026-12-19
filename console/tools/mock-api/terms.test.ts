import { describe, expect, it } from "vitest";
import { createBaseState } from "./fixtures";
import { handleConsoleRequest } from "./routes";
import { freshSignup } from "./scenarios/fresh-signup";

const call = async (state: ReturnType<typeof createBaseState>, path: string, init?: RequestInit) =>
  handleConsoleRequest(new Request(`http://mock${path}`, init), state);

describe("mock Terms of Service", () => {
  it("keeps each account's acceptance and consent to itself", async () => {
    const state = freshSignup.build(createBaseState());
    const other = state.accounts.find((a) => a.userID !== state.user.userID)!;
    expect(
      await (await call(state, `/api/v2/users/${state.user.userID}/tos-status`)).json(),
    ).toEqual({ has_accepted: false });
    await call(state, "/api/v2/terms-of-service/accept", {
      method: "POST",
      body: JSON.stringify({ userID: state.user.userID, tosID: 2, ageAcknowledged: true }),
    });
    await call(state, "/api/v5/user-acknowledgements", {
      method: "PUT",
      body: JSON.stringify({ acknowledgementKey: "k", metadata: {} }),
    });
    expect(state.termsAccepted[state.user.userID]?.version).toBe("2.0");
    const status = (await (
      await call(state, `/api/v2/users/${state.user.userID}/tos-status`)
    ).json()) as { accepted_at: string };
    expect(status.accepted_at).toBe(state.termsAccepted[state.user.userID]?.at);
    expect((await call(state, "/api/v2/users/%E0%A4%A/tos-status")).status).toBe(401);

    // Switching the session shows the other account's own records, not the new ones.
    await call(state, "/api/v5/auth/session/switch", {
      method: "POST",
      body: JSON.stringify({ userID: other.userID }),
    });
    const rows = (await (await call(state, "/api/v5/user-acknowledgements")).json()) as {
      acknowledgements: Array<{ acknowledgementKey: string }>;
    };
    expect(rows.acknowledgements.map((a) => a.acknowledgementKey)).not.toContain("k");
    // Another account's status is not readable.
    expect((await call(state, `/api/v2/users/uid-pat/tos-status`)).status).toBe(401);
  });
});
