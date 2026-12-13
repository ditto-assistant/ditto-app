import { createEffect, createMemo, createSignal, on, onCleanup } from "solid-js";
import { createRetainedQuery, fetchDitto, isSimulator, useQuery } from "@heyditto/console-core";
import { DITTO_CODE_INSTALL_URL, reviewAPI } from "@heyditto/api-client";
import type { DittoCodeInstallation } from "@heyditto/api-client";
import { errorMessage } from "@heyditto/console-ui";
import { useInvalidate } from "../hooks";
import { type GitHubAccess, gitHubAccess } from "./githubAccess";

/**
 * After connecting: settled once the server answers for a linked account. A
 * stale "reconnect" (the old grant) is not an answer yet.
 */
const linkedAnswer = (state: GitHubAccess) =>
  state !== "loading" && state !== "connect" && state !== "reconnect" && state !== "error";

/** How long to keep reading GitHub after a connection or install window closes. */
export const SETTLE_MS = 30_000;
const VERIFY_INTERVAL_MS = 2_000;
/** While GitHub's install window is open (it may sit there): slower, and capped. */
const INSTALL_WINDOW_MS = 10 * 60_000;
const OPEN_WINDOW_INTERVAL_MS = 4_000;

/** Cache keys of everything the GitHub connection decides, per Ditto account. */
export const githubKeys = {
  status: (uid: string) => ["review-github", uid] as const,
  installation: (uid: string) => ["review-github-installation", uid] as const,
  repositories: (uid: string) => ["review-github-repos", uid] as const,
};

/**
 * `null` from a backend without the route (404/405): it cannot say, so the
 * repository list decides. Every other failure, a 409 reauthorization
 * included, is an error the page shows rather than an unknown.
 */
async function installationOrUnknown(uid: string): Promise<DittoCodeInstallation | null> {
  try {
    return await reviewAPI.installation(uid);
  } catch (cause) {
    const status = (cause as { status?: number } | null)?.status ?? 0;
    if (status === 404 || status === 405) return null;
    throw cause;
  }
}

/**
 * Where "Change repositories" goes: the installation's own settings on GitHub.
 * One on the viewer's account lives under /settings, one on an organization
 * under that organization's settings; with no id, GitHub's list of the
 * viewer's installations.
 */
export function installationSettingsURL(
  installation: DittoCodeInstallation | undefined,
  viewerLogin: string,
) {
  const id = installation?.installationId;
  if (!id) return "https://github.com/settings/installations";
  const owner = installation.accountLogin?.trim() ?? "";
  const viewer = viewerLogin.trim();
  // Without both logins an organization cannot be told apart from the
  // viewer's own account: GitHub's list of installations reaches either.
  if (!owner || !viewer) return "https://github.com/settings/installations";
  return owner.toLowerCase() !== viewer.toLowerCase()
    ? `https://github.com/organizations/${encodeURIComponent(owner)}/settings/installations/${id}`
    : `https://github.com/settings/installations/${id}`;
}

/**
 * The GitHub connection behind Ditto Review: its status query and the popup
 * OAuth flow. Shared by the first-run checklist and the connection section so
 * both CTAs do the same thing.
 */
export function useGitHubConnect(uid: () => string, onError: (message: string) => void) {
  const invalidate = useInvalidate();
  const status = useQuery(() => ({
    queryKey: githubKeys.status(uid()),
    queryFn: () => reviewAPI.githubStatus(uid()),
    enabled: !!uid(),
    // A 4xx (an older backend, a revoked session) is an answer: show it now.
    retry: (failureCount: number, error: unknown) => {
      const code = (error as { status?: number } | null)?.status ?? 0;
      return !(code >= 400 && code < 500) && failureCount < 1;
    },
    // GitHub is often changed in another tab: the app, GitHub's own settings.
    refetchOnWindowFocus: true,
  }));
  const retained = createRetainedQuery({ query: status, scope: () => uid() });
  const linked = () =>
    retained.data()?.connected === true && retained.data()?.reauthorizationRequired !== true;
  // Asked only of a linked account: the answer comes from GitHub, live.
  const installation = useQuery(() => ({
    queryKey: githubKeys.installation(uid()),
    queryFn: () => installationOrUnknown(uid()),
    enabled: !!uid() && linked(),
    retry: 1,
    refetchOnWindowFocus: true,
  }));
  const installed = createRetainedQuery({ query: installation, scope: () => uid() });
  const repositories = useQuery(() => ({
    queryKey: githubKeys.repositories(uid()),
    queryFn: () => reviewAPI.repositories(uid()),
    enabled: !!uid() && linked() && installed.isReady() && installed.data()?.installed !== false,
    refetchOnWindowFocus: true,
  }));
  const repoList = createRetainedQuery({ query: repositories, scope: () => uid() });
  const access = createMemo(() =>
    gitHubAccess({
      status: retained.data(),
      statusFailed: status.isError,
      installation: installed.isReady() ? (installed.data() ?? null) : undefined,
      installationFailed: installation.isError,
      repositories: repoList.isReady() ? (repoList.data()?.repos.length ?? 0) : undefined,
      repositoriesFailed: repositories.isError,
    }),
  );
  /** Everything the connection decides, read again from the server. */
  const recheck = () =>
    invalidate(
      githubKeys.status(uid()),
      githubKeys.installation(uid()),
      githubKeys.repositories(uid()),
    );
  /** The access and what it covers, to tell when GitHub reports a change. */
  const snapshot = () => ({
    access: access(),
    key: JSON.stringify([
      installed.data()?.installationId ?? null,
      (repoList.data()?.repos ?? []).map((repo) => repo.fullName).sort(),
    ]),
  });
  /** A recheck the person asked for: a failure is theirs to see. */
  const recheckOrReport = () =>
    recheck().then(
      // A fresh answer replaces whatever an earlier wait concluded.
      () => setUnconfirmed(null),
      (cause: unknown) => {
        if (active) onError(errorMessage(cause));
      },
    );
  const [busy, setBusy] = createSignal(false);
  const [installing, setInstalling] = createSignal(false);
  /** Which wait is running: after connecting, or after GitHub's install window. */
  const [verifying, setVerifying] = createSignal<"connect" | "install" | null>(null);
  /** Which bounded wait ended without GitHub reporting what it was waiting for. */
  const [unconfirmed, setUnconfirmed] = createSignal<"connect" | "install" | null>(null);
  // Another account never inherits the last one's wait or its outcome.
  createEffect(
    on(
      uid,
      () => {
        // Its GitHub window too: closing it later must not start a wait for
        // this account on the last one's snapshot.
        cancelPopup();
        stopInstall(true);
        stopVerify();
        setUnconfirmed(null);
      },
      { defer: true },
    ),
  );
  let active = true;
  let cancelPopup = () => {};
  let stopInstall: (closeWindow?: boolean) => void = () => {};
  let stopVerify = () => {};
  onCleanup(() => {
    active = false;
    cancelPopup();
    stopInstall(true);
    stopVerify();
  });

  /**
   * Read the connection, installation and repositories again every
   * `intervalMs` until `settled` (by default: Ditto can read a repository),
   * for at most `forMs`.
   * GitHub can take a few seconds to report a new installation or grant, and
   * nothing is marked done from the attempt itself. It belongs to the account
   * that started it: a switch to another account stops it.
   */
  const verify = (
    kind: "connect" | "install",
    forMs: number,
    intervalMs: number,
    settled: (state: GitHubAccess) => boolean,
  ) => {
    stopVerify();
    const owner = uid();
    const deadline = Date.now() + forMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const stop = (timedOut: boolean) => {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      stopVerify = () => {};
      if (!active) return;
      setVerifying(null);
      setUnconfirmed(timedOut && uid() === owner ? kind : null);
    };
    stopVerify = () => stop(false);
    setVerifying(kind);
    setUnconfirmed(null);
    const tick = async () => {
      if (!active || uid() !== owner) return stop(false);
      await recheck().catch(() => undefined);
      if (stopped) return;
      if (!active || uid() !== owner) return stop(false);
      if (settled(access())) return stop(false);
      if (Date.now() >= deadline) {
        // GitHub's window is still open: the person may still be choosing.
        // Nothing is "unconfirmed" until they close it (the settle after
        // closing decides that).
        return stop(kind === "connect" || !installing());
      }
      timer = setTimeout(() => void tick(), intervalMs);
    };
    void tick();
  };

  /**
   * Install Ditto Code, or (`change`) change which repositories an existing
   * installation can read, on GitHub. GitHub tells this page nothing when it
   * is done, so everything is read again when its window closes (and on
   * "Check again"). Never rejects: failures go to `onError`.
   */
  const install = async (options: { change?: boolean } = {}) => {
    // A wait already under way is the answer to the last attempt: never
    // replace it with another window.
    if (installing() || verifying()) return;
    onError("");
    const simBefore = snapshot();
    const settledAfterSim = (state: GitHubAccess) =>
      state === "ready" && (simBefore.access !== "ready" || snapshot().key !== simBefore.key);
    if (isSimulator()) {
      const owner = uid();
      setInstalling(true);
      try {
        await fetchDitto("/__mock/github-install", { method: "POST" });
      } catch (cause) {
        if (active && uid() === owner) onError(errorMessage(cause));
        return;
      } finally {
        if (active) setInstalling(false);
      }
      // An answer that lands after an account switch belongs to the last one.
      if (!active || uid() !== owner) return;
      verify("install", SETTLE_MS, VERIFY_INTERVAL_MS, settledAfterSim);
      return;
    }
    const target = options.change
      ? installationSettingsURL(
          installed.data() ?? undefined,
          retained.data()?.connection?.githubLogin ?? "",
        )
      : DITTO_CODE_INSTALL_URL;
    // What GitHub must report differently before the wait is over: for an
    // account that could already read repositories, "ready" is not news.
    const before = snapshot();
    const settledAfter = (state: GitHubAccess) => {
      const settled =
        state === "ready" && (before.access !== "ready" || snapshot().key !== before.key);
      // Installation returns to the app's cross-origin callback, not this
      // console's OAuth callback. Close the window we own once fresh server
      // reads confirm its new grant; no callback message grants access.
      if (settled) stopInstall(true);
      return settled;
    };
    const popup = window.open(target, "ditto-code-install", "popup=1,width=1020,height=760");
    if (!popup) {
      onError("Allow popups to open GitHub, then try again.");
      return;
    }
    setInstalling(true);
    // Someone can finish on GitHub and leave its window open: keep reading
    // while it is (for at most INSTALL_WINDOW_MS, then stop waiting on it; the
    // page still rechecks on focus and on Check again), and a short settle
    // once it closes.
    verify("install", INSTALL_WINDOW_MS, OPEN_WINDOW_INTERVAL_MS, settledAfter);
    // The window is watched until it closes (or the page goes): closing it
    // after the read loop's cap still starts the settle that decides.
    const timer = setInterval(() => {
      if (!popup.closed) return;
      stopInstall();
      verify("install", SETTLE_MS, VERIFY_INTERVAL_MS, settledAfter);
    }, 500);
    stopInstall = (closeWindow = false) => {
      clearInterval(timer);
      stopInstall = () => {};
      // Leaving the page closes the window it opened.
      if (closeWindow && !popup.closed) popup.close();
      if (active) setInstalling(false);
    };
  };
  const connect = async () => {
    // Nor replace the install wait that follows GitHub's window.
    if (busy() || installing() || verifying()) return;
    const popup = isSimulator()
      ? null
      : window.open("about:blank", "ditto-review-github", "popup=1,width=600,height=720");
    if (!isSimulator() && !popup) {
      onError("Allow popups to connect GitHub, then try again.");
      return;
    }
    setBusy(true);
    onError("");
    const redirect = `${window.location.origin}/github/callback`;
    // The connection belongs to the account that asked for it: a switch while
    // a request is out ends it, never a wait for the new account.
    const owner = uid();
    const switched = () => !active || uid() !== owner;
    try {
      const auth = await reviewAPI.authorize(owner, redirect);
      if (switched()) {
        popup?.close();
        return;
      }
      if (isSimulator()) {
        verify("connect", SETTLE_MS, VERIFY_INTERVAL_MS, linkedAnswer);
        return;
      }
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const finish = (cause?: Error) => {
          if (settled) return;
          settled = true;
          clearInterval(timer);
          clearTimeout(deadline);
          window.removeEventListener("message", receive);
          popup?.close();
          if (cause) reject(cause);
          else resolve();
        };
        const receive = (event: MessageEvent) => {
          if (
            event.origin !== window.location.origin ||
            event.source !== popup ||
            event.data?.type !== "ditto-review-github"
          )
            return;
          if (
            event.data.state !== auth.state ||
            typeof event.data.code !== "string" ||
            !event.data.code
          ) {
            finish(new Error("GitHub authorization did not complete. Try connecting again."));
            return;
          }
          window.removeEventListener("message", receive);
          clearInterval(timer);
          void reviewAPI.callback(owner, event.data.code, auth.state, redirect).then(
            () => finish(),
            (e: unknown) => finish(new Error(errorMessage(e))),
          );
        };
        const timer = setInterval(() => {
          if (popup?.closed) finish(new Error("GitHub connection was cancelled."));
        }, 500);
        const deadline = setTimeout(
          () => finish(new Error("GitHub connection timed out.")),
          300000,
        );
        cancelPopup = () => finish(new Error("Workspace changed."));
        window.addEventListener("message", receive);
        if (popup) popup.location.href = auth.url;
      });
      if (switched()) return;
      // Until the server reports the new connection and GitHub's installation
      // answer for it, never a moment's stale "not connected".
      verify("connect", SETTLE_MS, VERIFY_INTERVAL_MS, linkedAnswer);
    } catch (cause) {
      popup?.close();
      if (!switched()) onError(errorMessage(cause));
    } finally {
      if (active) setBusy(false);
    }
  };
  return {
    status,
    installation: installed,
    repositories: repoList,
    access,
    recheck: recheckOrReport,
    install,
    installing,
    /** Reading GitHub again after a connection or installation. */
    verifying: () => verifying() !== null,
    verifyingConnect: () => verifying() === "connect",
    verifyingInstall: () => verifying() === "install",
    /** An installation wait ended with no change from GitHub. */
    unconfirmed: () => unconfirmed() === "install",
    /** A connection wait ended without the server reporting the new connection. */
    connectUnconfirmed: () => unconfirmed() === "connect",
    connected: () => retained.data()?.connected === true,
    /** The viewer's own GitHub login, when the backend sends it ("" otherwise). */
    login: () => retained.data()?.connection?.githubLogin?.trim() ?? "",
    ready: () => retained.isReady(),
    busy,
    connect,
  };
}
