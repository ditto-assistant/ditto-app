import type { DittoCodeInstallation } from "@heyditto/api-client";

/**
 * Where an account stands on the way to repositories Ditto can read.
 *
 * Connecting GitHub (authorizing the account) and installing the Ditto Code
 * GitHub App (granting it repositories) are separate on GitHub, and only the
 * second lets Ditto see a repository: the connection's token lists only
 * repositories an installation covers. So each is its own state, and "ready"
 * comes from the backend's live answers, never from an OAuth callback alone.
 *
 * - `loading`   — not known yet; never shown as "not connected".
 * - `error`     — the status request failed and there is no answer.
 * - `connect`   — no GitHub account linked.
 * - `reconnect` — linked, but GitHub revoked or expired the grant.
 * - `install`   — linked, and no Ditto Code installation the account can reach
 *                 (never installed, uninstalled, or an organization owner has
 *                 not approved the request yet).
 * - `no-repos`  — installed, but it can read no repository (none selected).
 * - `ready`     — installed with at least one readable repository, or linked
 *                 on a backend that cannot report installations (404).
 *
 * A check that failed is `error`, never `ready`: only a successful answer that
 * Ditto can read a repository completes anything. A failed installation check
 * stops there rather than falling back to the repository list, which would
 * say nothing about whether the app is installed.
 */
export type GitHubAccess =
  | "loading"
  | "error"
  | "connect"
  | "reconnect"
  | "install"
  | "no-repos"
  | "ready";

export type GitHubStatusAnswer = {
  connected: boolean;
  reauthorizationRequired?: boolean;
  connection?: { githubLogin?: string; installationId?: number | null };
};

export function gitHubAccess(input: {
  status: GitHubStatusAnswer | undefined;
  statusFailed: boolean;
  /**
   * The installation endpoint: an answer, `null` when the backend has no such
   * route (an older backend: 404), `undefined` while pending.
   */
  installation: DittoCodeInstallation | null | undefined;
  installationFailed?: boolean;
  /** Readable repositories: a count, or `undefined` while pending. */
  repositories: number | undefined;
  repositoriesFailed?: boolean;
}): GitHubAccess {
  const status = input.status;
  if (input.statusFailed) return "error";
  if (!status) return "loading";
  if (status.reauthorizationRequired) return "reconnect";
  if (!status.connected) return "connect";
  // A failed check is never read past, even over data an earlier one cached:
  // "ready" must come from answers that are all current.
  if (input.installationFailed) return "error";
  if (input.installation === undefined) return "loading";
  if (input.installation?.installed === false) return "install";
  if (input.repositoriesFailed) return "error";
  if (input.repositories === undefined) return "loading";
  if (input.repositories === 0) return "no-repos";
  return "ready";
}

/** Whether Ditto can read at least one of the account's repositories. */
export function gitHubAccessReady(access: GitHubAccess) {
  return access === "ready";
}

/** A definite answer that the account still has something to do on GitHub. */
export function gitHubAccessMissing(access: GitHubAccess) {
  return (
    access === "connect" || access === "reconnect" || access === "install" || access === "no-repos"
  );
}
