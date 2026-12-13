import { describe, expect, it } from "vitest";
import { createBaseState } from "./fixtures";
import { handleConsoleRequest } from "./routes";
import { newDeveloper } from "./scenarios/new-developer";

const call = async (state: ReturnType<typeof createBaseState>, path: string, init?: RequestInit) =>
  handleConsoleRequest(new Request(`http://mock${path}`, init), state);

describe("mock Ditto Code install", () => {
  it("treats a retry before the install is visible as the same install", async () => {
    const state = newDeveloper.build(createBaseState());
    let now = 1_000_000;
    state.nowMs = () => now;
    state.reviewGithubConnected = true;
    const repos = async () =>
      (
        (await (await call(state, `/api/v2/users/${state.user.userID}/github/repos`)).json()) as {
          repos: unknown[];
        }
      ).repos.length;
    await call(state, "/__mock/github-install", { method: "POST" });
    await call(state, "/__mock/github-install", { method: "POST" });
    now += 2_000;
    const granted = await repos();
    expect(granted).toBeGreaterThan(0);
    expect(state.reviewGithubExtraRepos).toBe(0);
    // Once visible, a change of repositories grants the next one.
    await call(state, "/__mock/github-install", { method: "POST" });
    expect(await repos()).toBe(granted + 1);
  });
});
