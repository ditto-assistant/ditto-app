import { toast } from "sonner-solid"
import { msg, type TranslateFn } from "@/i18n"
import type { ModelRouting } from "@/api/LLM"

/**
 * The `model.routing` notice the backend sends before a reply starts, when
 * Auto gave the turn to the strongest model. Returns null for anything else:
 * a malformed frame, or a rung that is not announced.
 */
export function strongestModelRouting(data: unknown): ModelRouting | null {
  if (!data || typeof data !== "object") return null
  const routing = data as Partial<ModelRouting>
  if (routing.mode !== "auto" || routing.tier !== "strongest") return null
  return {
    mode: routing.mode,
    level: typeof routing.level === "string" ? routing.level : "",
    tier: routing.tier,
    reason: typeof routing.reason === "string" ? routing.reason : "",
    decisionMs: typeof routing.decisionMs === "number" ? routing.decisionMs : 0,
    ...(typeof routing.model === "string" && routing.model
      ? { model: routing.model }
      : {}),
  }
}

const MUTED_KEY = "ditto:strongest-model-notice:muted"

/**
 * Whether the user pressed "Don't show again" on this device. Storage that
 * cannot be read counts as not muted: the notice is the safe default.
 */
export function strongestModelNoticeMuted(): boolean {
  try {
    return localStorage.getItem(MUTED_KEY) === "1"
  } catch {
    return false
  }
}

export function muteStrongestModelNotice(): void {
  try {
    localStorage.setItem(MUTED_KEY, "1")
  } catch {
    // Private mode or blocked storage: the notice simply shows again.
  }
}

/**
 * Tells the user, as the wait begins, that this reply is coming from the
 * strongest model. It is the slowest and most expensive rung, so they hear
 * about it up front instead of wondering why the reply is slow. One toast per
 * turn: the same notice can arrive over both the send stream and the socket.
 *
 * The toast carries "Don't show again", remembered on this device. Which model
 * answered stays on each reply's usage details either way.
 */
export function announceStrongestModel(
  data: unknown,
  turnKey: string,
  t: TranslateFn
): boolean {
  if (!strongestModelRouting(data) || strongestModelNoticeMuted()) return false
  toast.info(t(msg("Using the strongest model for this message")), {
    id: `strongest-model:${turnKey}`,
    description: t(
      msg("It looked hard, so the reply will be slower and cost more.")
    ),
    duration: 8_000,
    action: {
      label: t(msg("Don't show again")),
      // Pressing the action closes the toast.
      onClick: muteStrongestModelNotice,
    },
  })
  return true
}
