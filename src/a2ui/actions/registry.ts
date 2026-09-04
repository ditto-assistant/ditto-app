/**
 * What a generated card is allowed to DO.
 *
 * Until now a card's only verb was `respond`: its buttons sent a chat message
 * as the user. That is fine for "shall I?" and useless for "do it" — every
 * card was a question. Tasks, updates and suggestions all need buttons that
 * actually approve, cancel, open and navigate.
 *
 * Same boundary as `settings/registry.ts`, for the same reason: the model
 * names an action and supplies arguments; Ditto owns the list and every
 * implementation. An action that is not in this file cannot be invoked, so the
 * blast radius is enumerable by reading one array.
 *
 * Two safety properties are structural rather than advisory:
 *   - `destructive` actions are never rendered as the primary button, and the
 *     card must ask before running them.
 *   - `run` receives only the arguments the definition declares, so a card
 *     cannot smuggle extra parameters into a handler.
 */

export type ActionArgs = Record<string, string>

export interface ActionHost {
  /** Open a specific Settings tab, e.g. "agents". */
  openSettingsTab: (tab: string) => void
  /** Start the GitHub OAuth flow in place. */
  connectGitHub: () => Promise<void> | void
  approveTask: (jobId: string) => Promise<void> | void
  cancelTask: (jobId: string) => Promise<void> | void
  openFile: (fileId: string) => void
}

export interface ActionDefinition {
  key: string
  /** Default button label; a card may override with its own wording. */
  label: string
  /** Argument names this action reads. Anything else is dropped. */
  args: string[]
  /**
   * Irreversible or disruptive. Rendered with the destructive tone, never as
   * the primary button, and confirmed before it runs.
   */
  destructive?: boolean
  run: (host: ActionHost, args: ActionArgs) => Promise<void> | void
}

export const ACTIONS: ActionDefinition[] = [
  {
    key: "approveTask",
    label: "Approve & run",
    args: ["jobId"],
    run: (host, args) => host.approveTask(args.jobId),
  },
  {
    key: "cancelTask",
    label: "Stop",
    args: ["jobId"],
    // Stopping a run throws away in-flight work and cannot be resumed.
    destructive: true,
    run: (host, args) => host.cancelTask(args.jobId),
  },
  {
    // The point of a card is that the thing happens IN it. Sending someone to
    // Settings to press a button we could have offered here is a card that
    // gave instructions instead of doing the work.
    key: "connectGitHub",
    label: "Connect GitHub",
    args: [],
    run: (host) => host.connectGitHub(),
  },
  {
    key: "openSettingsTab",
    label: "Open settings",
    args: ["tab"],
    run: (host, args) => host.openSettingsTab(args.tab),
  },
  {
    key: "openFile",
    label: "Open file",
    args: ["fileId"],
    run: (host, args) => host.openFile(args.fileId),
  },
]

const BY_KEY = new Map(ACTIONS.map((a) => [a.key, a]))

export function findAction(key: string): ActionDefinition | undefined {
  return BY_KEY.get(key)
}

/** Every key, for the wire schema. Sorted so the enum is stable. */
export const ACTION_KEYS = ACTIONS.map((a) => a.key).sort()

export type ActionOutcome =
  | { status: "ran" }
  | { status: "unknown-action" }
  | { status: "missing-args"; missing: string[] }
  | { status: "needs-confirmation"; action: ActionDefinition }

/**
 * Run an action.
 *
 * `confirmed` must be true for a destructive action; otherwise this returns
 * `needs-confirmation` WITHOUT running anything, so the caller is forced to
 * ask. A card can therefore never quietly stop a job because the model felt
 * confident.
 */
export async function runAction(
  host: ActionHost,
  key: string,
  args: ActionArgs,
  options: { confirmed?: boolean } = {}
): Promise<ActionOutcome> {
  const action = BY_KEY.get(key)
  if (!action) return { status: "unknown-action" }

  const missing = action.args.filter((name) => !args[name])
  if (missing.length > 0) return { status: "missing-args", missing }

  if (action.destructive && !options.confirmed) {
    return { status: "needs-confirmation", action }
  }

  // Only declared arguments reach the handler.
  const allowed: ActionArgs = {}
  for (const name of action.args) allowed[name] = args[name]

  await action.run(host, allowed)
  return { status: "ran" }
}
