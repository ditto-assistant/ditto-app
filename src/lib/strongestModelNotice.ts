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

/**
 * Tells the user, as the wait begins, that this reply is coming from the
 * strongest model. It is the slowest and most expensive rung, so they hear
 * about it up front instead of wondering why the reply is slow. One toast per
 * turn: the same notice can arrive over both the send stream and the socket.
 */
export function announceStrongestModel(
  data: unknown,
  turnKey: string,
  t: TranslateFn
): boolean {
  if (!strongestModelRouting(data)) return false
  toast.info(t(msg("Using the strongest model for this message")), {
    id: `strongest-model:${turnKey}`,
    description: t(
      msg("It looked hard, so the reply will be slower and cost more.")
    ),
    duration: 8_000,
  })
  return true
}
