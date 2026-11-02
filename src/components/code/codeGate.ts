import type { GitHubStatus } from "@/api/github"

/**
 * What Code mode needs before it can start a task on a repository.
 *
 * - `loading`    — not known yet. `useGitHubStatus` seeds a disconnected
 *                  placeholder, so a placeholder answer is NOT a real "not
 *                  connected" and must not flash the connect card.
 * - `error`      — the status request failed and there is no real answer.
 * - `connect`    — no GitHub account linked.
 * - `reconnect`  — linked, but GitHub revoked or expired the grant.
 * - `install`    — linked, and the backend says the Ditto Code GitHub App has
 *                  no installation the user can reach.
 * - `unverified` — linked, and the backend cannot say whether the app is
 *                  installed (it predates the installation endpoint). Starting
 *                  stays allowed, as it was before Code mode existed.
 * - `ready`      — linked and installed.
 */
export type CodeGateState =
  | "loading"
  | "error"
  | "connect"
  | "reconnect"
  | "install"
  | "unverified"
  | "ready"

export interface CodeGateInput {
  isPending: boolean
  isPlaceholderData: boolean
  isError: boolean
  status: GitHubStatus | undefined
  /**
   * The installation endpoint's answer: `true`/`false` when the backend knows,
   * `undefined` when it cannot say (endpoint missing or failing).
   */
  installed: boolean | undefined
  /** The installation endpoint has not answered yet. */
  installationPending: boolean
}

export function codeGateState(input: CodeGateInput): CodeGateState {
  if (input.isError && (!input.status || input.isPlaceholderData))
    return "error"
  if (input.isPending || input.isPlaceholderData || !input.status)
    return "loading"
  const status = input.status
  if (status.reauthorizationRequired) return "reconnect"
  if (!status.connected || !status.connection) return "connect"
  if (status.connection.installationId) return "ready"
  if (input.installed === true) return "ready"
  if (input.installationPending) return "loading"
  if (input.installed === false) return "install"
  return "unverified"
}

/** Whether the start-task composer may dispatch. */
export function codeGateAllowsStart(state: CodeGateState): boolean {
  return state === "ready" || state === "unverified"
}

export const DITTO_CODE_INSTALL_URL =
  "https://github.com/apps/ditto-code/installations/new"
