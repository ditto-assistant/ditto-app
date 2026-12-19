/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGitHubConnect } from "./github";

const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  installation: vi.fn(),
  repositories: vi.fn(),
  authorize: vi.fn(),
  callback: vi.fn(),
}));
vi.mock("@heyditto/api-client", async (original) => {
  const actual = await original<typeof import("@heyditto/api-client")>();
  return {
    ...actual,
    reviewAPI: {
      ...actual.reviewAPI,
      githubStatus: mocks.status,
      installation: mocks.installation,
      repositories: mocks.repositories,
      authorize: mocks.authorize,
      callback: mocks.callback,
    },
  };
});

type Hook = ReturnType<typeof useGitHubConnect>;

function mount(initialUid = "user-a") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const [uid, setUid] = createSignal(initialUid);
  const errors: string[] = [];
  let hook!: Hook;
  // A component body is untracked, so switching accounts keeps this one hook
  // (an inline read would remount it and hide what an account switch leaves).
  function Probe() {
    hook = useGitHubConnect(uid, (message) => message && errors.push(message));
    return <span data-testid="access">{hook.access()}</span>;
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>
  ));
  return { hook: () => hook, setUid, errors, client };
}

/** A GitHub window this page opened; `close()` is the person closing it. */
function fakePopup() {
  const popup = { closed: false, location: { href: "" }, close: () => (popup.closed = true) };
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  return popup;
}

beforeEach(() => {
  mocks.status.mockResolvedValue({ connected: true, connection: { githubLogin: "pat" } });
  mocks.installation.mockResolvedValue({ installed: false });
  mocks.repositories.mockResolvedValue({ repos: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("useGitHubConnect refresh", () => {
  it("shows repositories in the same session once GitHub reports a new installation", async () => {
    const { hook } = mount();
    await waitFor(() => expect(hook().access()).toBe("install"));
    const popup = fakePopup();
    void hook().install();
    expect(hook().installing()).toBe(true);

    // Installed on GitHub, but GitHub takes a read to report it.
    mocks.installation
      .mockResolvedValueOnce({ installed: false })
      .mockResolvedValue({ installed: true, installationId: 7, accountLogin: "pat" });
    mocks.repositories.mockResolvedValue({ repos: [{ fullName: "pat/api" }] });
    popup.close();

    await waitFor(() => expect(hook().access()).toBe("ready"), { timeout: 10_000 });
    expect(
      hook()
        .repositories.data()
        ?.repos.map((r) => r.fullName),
    ).toEqual(["pat/api"]);
    await waitFor(() => expect(hook().verifying()).toBe(false));
    expect(hook().unconfirmed()).toBe(false);
    // The wait stops once ready: no more reads.
    const reads = mocks.installation.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(mocks.installation.mock.calls.length).toBe(reads);
  }, 20_000);

  it("replaces a cached empty repository list after access is granted", async () => {
    mocks.installation.mockResolvedValue({ installed: true, installationId: 7 });
    const { hook } = mount();
    await waitFor(() => expect(hook().access()).toBe("no-repos"));
    const popup = fakePopup();
    void hook().install();
    mocks.repositories.mockResolvedValue({ repos: [{ fullName: "pat/web" }] });
    popup.close();
    await waitFor(() => expect(hook().access()).toBe("ready"), { timeout: 10_000 });
  }, 20_000);

  it("keeps reading while GitHub's window stays open", async () => {
    const { hook } = mount();
    await waitFor(() => expect(hook().access()).toBe("install"));
    const popup = fakePopup();
    void hook().install();
    mocks.installation.mockResolvedValue({ installed: true, installationId: 7 });
    mocks.repositories.mockResolvedValue({ repos: [{ fullName: "pat/api" }] });
    await waitFor(() => expect(hook().access()).toBe("ready"), { timeout: 10_000 });
    // The cross-origin installation callback cannot finish the console's
    // OAuth handshake. Fresh server confirmation must close our window too.
    await waitFor(() => expect(popup.closed).toBe(true), { timeout: 6_000 });
    expect(hook().installing()).toBe(false);
  }, 20_000);

  it("keeps an unchanged grant's GitHub window open until the person finishes", async () => {
    mocks.installation.mockResolvedValue({ installed: true, installationId: 7 });
    mocks.repositories.mockResolvedValue({ repos: [{ fullName: "pat/api" }] });
    const { hook } = mount();
    await waitFor(() => expect(hook().access()).toBe("ready"));
    const popup = fakePopup();
    void hook().install({ change: true });
    await new Promise((resolve) => setTimeout(resolve, 4_500));
    expect(popup.closed).toBe(false);
    expect(hook().installing()).toBe(true);
  }, 10_000);

  it("keeps waiting on Change repositories until GitHub reports the new grant", async () => {
    mocks.installation.mockResolvedValue({
      installed: true,
      installationId: 7,
      accountLogin: "pat",
    });
    mocks.repositories.mockResolvedValue({ repos: [{ fullName: "pat/api" }] });
    const { hook } = mount();
    await waitFor(() => expect(hook().access()).toBe("ready"));
    const opened = vi.spyOn(window, "open");
    const popup = fakePopup();
    opened.mockReturnValue(popup as unknown as Window);
    void hook().install({ change: true });
    expect(opened.mock.calls[0]?.[0]).toBe("https://github.com/settings/installations/7");
    popup.close();
    // Already ready: the first reads say nothing new, so the wait goes on.
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(hook().verifying()).toBe(true);
    mocks.repositories.mockResolvedValue({
      repos: [{ fullName: "pat/api" }, { fullName: "pat/web" }],
    });
    await waitFor(() => expect(hook().repositories.data()?.repos.length).toBe(2), {
      timeout: 6_000,
    });
    await waitFor(() => expect(hook().verifying()).toBe(false), { timeout: 6_000 });
    expect(hook().unconfirmed()).toBe(false);
  }, 20_000);

  it("forgets an unconfirmed wait on a fresh answer and on an account switch", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { hook, setUid } = mount();
      await waitFor(() => expect(hook().access()).toBe("install"));
      const popup = fakePopup();
      void hook().install();
      popup.close();
      await vi.advanceTimersByTimeAsync(35_000);
      await waitFor(() => expect(hook().unconfirmed()).toBe(true));
      expect(hook().connectUnconfirmed()).toBe(false);
      await hook().recheck();
      expect(hook().unconfirmed()).toBe(false);

      void hook().install();
      fakePopup().close();
      await vi.advanceTimersByTimeAsync(35_000);
      await waitFor(() => expect(hook().unconfirmed()).toBe(true));
      setUid("user-b");
      await waitFor(() => expect(hook().unconfirmed()).toBe(false));
    } finally {
      vi.useRealTimers();
    }
  }, 30_000);

  it("ends a wait at once when another account signs in", async () => {
    const { hook, setUid } = mount();
    await waitFor(() => expect(hook().access()).toBe("install"));
    fakePopup();
    void hook().install();
    await waitFor(() => expect(hook().verifying()).toBe(true));
    setUid("user-b");
    await waitFor(() => expect(hook().verifying()).toBe(false), { timeout: 500 });
  });

  it("does not start a connection while GitHub's install window is open", async () => {
    mocks.authorize.mockResolvedValue({ url: "https://github.com/login", state: "s" });
    const { hook } = mount();
    await waitFor(() => expect(hook().access()).toBe("install"));
    fakePopup();
    void hook().install();
    await hook().connect();
    expect(mocks.authorize).not.toHaveBeenCalled();
  });

  it("closes GitHub's window and drops its watcher when another account signs in", async () => {
    const { hook, setUid } = mount();
    await waitFor(() => expect(hook().access()).toBe("install"));
    const popup = fakePopup();
    void hook().install();
    await waitFor(() => expect(hook().installing()).toBe(true));
    setUid("user-b");
    await waitFor(() => expect(hook().installing()).toBe(false), { timeout: 500 });
    expect(popup.closed).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(hook().verifying()).toBe(false);
  });

  it("does not replace the wait after GitHub's window with a connection", async () => {
    mocks.authorize.mockResolvedValue({ url: "https://github.com/login", state: "s" });
    const { hook } = mount();
    await waitFor(() => expect(hook().access()).toBe("install"));
    const popup = fakePopup();
    void hook().install();
    popup.close();
    await waitFor(() => expect(hook().installing()).toBe(false));
    expect(hook().verifyingInstall()).toBe(true);
    await hook().connect();
    expect(mocks.authorize).not.toHaveBeenCalled();
    expect(hook().verifyingInstall()).toBe(true);
  });

  it("drops a connection whose request was still out when another account signed in", async () => {
    mocks.status.mockResolvedValue({ connected: false });
    let answer!: (value: { url: string; state: string }) => void;
    mocks.authorize.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { hook, setUid, errors } = mount();
    await waitFor(() => expect(hook().access()).toBe("connect"));
    const popup = fakePopup();
    const done = hook().connect();
    setUid("user-b");
    answer({ url: "https://github.com/login", state: "s" });
    await done;
    expect(popup.closed).toBe(true);
    expect(popup.location.href).toBe("");
    expect(hook().verifying()).toBe(false);
    expect(errors).toEqual([]);
  });

  it("closes the GitHub sign-in window without an error when another account signs in", async () => {
    mocks.status.mockResolvedValue({ connected: false });
    mocks.authorize.mockResolvedValue({ url: "https://github.com/login", state: "s" });
    const { hook, setUid, errors } = mount();
    await waitFor(() => expect(hook().access()).toBe("connect"));
    const popup = fakePopup();
    const done = hook().connect();
    await waitFor(() => expect(popup.location.href).toBe("https://github.com/login"));
    setUid("user-b");
    await done;
    expect(popup.closed).toBe(true);
    expect(mocks.callback).not.toHaveBeenCalled();
    expect(hook().verifying()).toBe(false);
    expect(errors).toEqual([]);
  });

  it("never reports a cancelled connection as connected", async () => {
    mocks.status.mockResolvedValue({ connected: false });
    mocks.authorize.mockResolvedValue({ url: "https://github.com/login", state: "s" });
    const { hook, errors } = mount();
    await waitFor(() => expect(hook().access()).toBe("connect"));
    const popup = fakePopup();
    const done = hook().connect();
    popup.close();
    await done;
    expect(errors).toContain("GitHub connection was cancelled.");
    expect(hook().access()).toBe("connect");
    expect(mocks.callback).not.toHaveBeenCalled();
    expect(hook().verifying()).toBe(false);
  });

  it("stops waiting for one account when another signs in", async () => {
    const { hook, setUid } = mount();
    await waitFor(() => expect(hook().access()).toBe("install"));
    fakePopup();
    void hook().install();
    await waitFor(() => expect(hook().verifying()).toBe(true));
    setUid("user-b");
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    // user-a's wait ended; nothing kept reading user-a.
    const forA = mocks.installation.mock.calls.filter(([uid]) => uid === "user-a").length;
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(mocks.installation.mock.calls.filter(([uid]) => uid === "user-a").length).toBe(forA);
    expect(hook().verifying()).toBe(false);
  }, 20_000);
});
