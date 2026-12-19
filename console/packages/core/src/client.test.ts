import { afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ ready: false, authStateReady: vi.fn(), token: vi.fn() }));
vi.mock("./firebase", () => ({
  isFirebaseConfigured: () => true,
  getFirebaseAuth: () => ({
    authStateReady: mocks.authStateReady,
    get currentUser() {
      return mocks.ready ? { getIdToken: mocks.token } : null;
    },
  }),
}));
vi.mock("./api-base", () => ({ getAPIBase: () => "https://pr-2605-api.heyditto.ai" }));
vi.mock("./simulator", () => ({ isSimulator: () => false }));
import { fetchDitto } from "./client";
afterEach(() => vi.unstubAllGlobals());
describe("preview Firebase restore", () => {
  it("waits for persisted auth before the first Workers preview request", async () => {
    vi.stubGlobal("window", {
      location: { hostname: "hash-console-platform.omni-aura.workers.dev" },
    });
    mocks.ready = false;
    mocks.authStateReady.mockImplementation(async () => {
      mocks.ready = true;
    });
    mocks.token.mockResolvedValue("restored-token");
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ userID: "preview-user" }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    await fetchDitto("/api/v5/auth/session");
    expect(mocks.authStateReady).toHaveBeenCalled();
    expect(fetch.mock.calls[0][1].headers.get("Authorization")).toBe("Bearer restored-token");
  });
  it("uses shared cookies on canonical first-party previews", async () => {
    vi.stubGlobal("window", { location: { hostname: "pr-2605-platform.heyditto.ai" } });
    const fetch = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ userID: "preview-user" }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    await fetchDitto("/api/v5/auth/session");
    expect(fetch.mock.calls[0][1].headers.has("Authorization")).toBe(false);
    expect(fetch.mock.calls[0][1].credentials).toBe("include");
  });
});
