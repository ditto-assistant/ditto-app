import { cleanup, render, waitFor } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "./auth";
import { queryClient } from "./query-client";
const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("./client", async (original) => ({
  ...(await original<typeof import("./client")>()),
  fetchDitto: api.fetch,
}));
vi.mock("./firebase", () => ({ isFirebaseConfigured: () => false, getFirebaseAuth: vi.fn() }));
let auth: ReturnType<typeof useAuth>;
function Probe() {
  auth = useAuth();
  return <span>{auth.user()?.email}</span>;
}
const session = (id: string) => ({ userID: id, email: `${id}@example.test`, emailVerified: true });
beforeEach(() => {
  api.fetch.mockReset();
  queryClient.clear();
});
afterEach(cleanup);
it("clears the previous identity's cache when a shared-session refresh changes account", async () => {
  api.fetch.mockResolvedValueOnce(session("a"));
  render(() => (
    <AuthProvider>
      <Probe />
    </AuthProvider>
  ));
  await waitFor(() => expect(auth.user()?.userID).toBe("a"));
  queryClient.setQueryData(["private"], "account a");
  api.fetch.mockResolvedValueOnce(session("b"));
  await auth.refresh();
  expect(auth.user()?.userID).toBe("b");
  expect(queryClient.getQueryData(["private"])).toBeUndefined();
});
it("rejects an older session response after a newer refresh settles", async () => {
  api.fetch.mockResolvedValueOnce(session("a"));
  render(() => (
    <AuthProvider>
      <Probe />
    </AuthProvider>
  ));
  await waitFor(() => expect(auth.user()?.userID).toBe("a"));
  let resolve!: (value: ReturnType<typeof session>) => void;
  api.fetch.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const old = auth.refresh();
  api.fetch.mockResolvedValueOnce(session("b"));
  await auth.refresh();
  resolve(session("a"));
  await old;
  expect(auth.user()?.userID).toBe("b");
});
it("does not let an in-flight refresh sign the user back in after logout", async () => {
  api.fetch.mockResolvedValueOnce(session("a"));
  render(() => (
    <AuthProvider>
      <Probe />
    </AuthProvider>
  ));
  await waitFor(() => expect(auth.user()?.userID).toBe("a"));
  let resolve!: (value: ReturnType<typeof session>) => void;
  api.fetch.mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const old = auth.refresh();
  api.fetch.mockResolvedValueOnce(undefined);
  await auth.signOut();
  resolve(session("a"));
  await old;
  expect(auth.user()).toBeNull();
});

it("hides the previous account immediately after switching, while the new session is still loading", async () => {
  api.fetch.mockResolvedValueOnce(session("a"));
  render(() => (
    <AuthProvider>
      <Probe />
    </AuthProvider>
  ));
  await waitFor(() => expect(auth.user()?.userID).toBe("a"));
  let resolve!: (value: ReturnType<typeof session>) => void;
  api.fetch.mockResolvedValueOnce(undefined).mockImplementationOnce(
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const switching = auth.switchAccount("b");
  await waitFor(() => expect(auth.user()).toBeNull());
  expect(auth.isPending()).toBe(true);
  resolve(session("b"));
  await switching;
  expect(auth.user()?.userID).toBe("b");
});

it("shows the sign-in surface when the anonymous bootstrap session check is CORS/network-blocked", async () => {
  // A cross-site Workers preview bearer-gates the session GET before anyone
  // signs in, so fetch throws a TypeError (no HTTP status). The console must
  // fall through to sign-in, not a fatal error boundary.
  api.fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  render(() => (
    <AuthProvider>
      <Probe />
    </AuthProvider>
  ));
  await waitFor(() => expect(auth.isPending()).toBe(false));
  // Null user == the sign-in surface (same state as an unauthenticated 401),
  // and crucially not a fatal sessionError boundary.
  expect(auth.user()).toBeNull();
  expect(auth.sessionError()).toBe("");
});

it("does not sign out a signed-in user on a transient refresh network failure", async () => {
  api.fetch.mockResolvedValueOnce(session("a"));
  render(() => (
    <AuthProvider>
      <Probe />
    </AuthProvider>
  ));
  await waitFor(() => expect(auth.user()?.userID).toBe("a"));
  api.fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await auth.refresh();
  // Still signed in; the blip surfaces as an error rather than a logout.
  expect(auth.user()?.userID).toBe("a");
  expect(auth.sessionError()).not.toBe("");
});
