import type { HomeTurnCardPlan } from "@/lib/homeTurnCard"

/**
 * A historical Home answer as plain text: the short message, then each card's
 * title and body (a data card contributes its title only).
 */
export function homeAnswerText(
  plan: Pick<HomeTurnCardPlan, "message" | "panels">
): string {
  return [
    // The view hides a message that repeats a card body; so does this.
    plan.panels.some((panel) => panel.body === plan.message)
      ? ""
      : plan.message,
    ...plan.panels.map((panel) =>
      [panel.title, panel.body].filter(Boolean).join("\n")
    ),
  ]
    .filter(Boolean)
    .join("\n\n")
}
