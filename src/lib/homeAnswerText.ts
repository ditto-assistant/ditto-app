import type { HomePlan } from "@/lib/homePanels"

/**
 * A Home answer as plain text: the short message, then each card's title and
 * body (a data card contributes its title only). It is what an agent reads
 * of a Home turn, in Main's history or in a hand-off draft.
 */
export function homeAnswerText(
  plan: Pick<HomePlan, "message" | "panels">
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
