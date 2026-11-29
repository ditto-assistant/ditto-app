import type { CrossToolIntent } from "@/api/crossTool"
import {
  type CrossToolStepID,
  crossToolStepIDs,
} from "@/components/onboarding/crossToolModel"

/**
 * The active `/onboarding` subflows, as data.
 *
 * Plain sign-ups and returning visits go straight to Ditto's chat (`/`).
 * `/onboarding` only serves the focused flows that still live on this route:
 * a Terms re-acceptance (`?return=<path>`), a template agent setup
 * (`?template=` / `?journey=`), and a paid-ad cross-tool setup (`?intent=`).
 */

export type OnboardingStepID = "terms" | "template" | CrossToolStepID | "done"

export type OnboardingMode = "full" | "terms-only"

export type OnboardingStepMeta = {
  id: OnboardingStepID
  /** Short label for the progress rail. */
  label: string
  /** Terms is the only step that cannot be skipped. */
  required: boolean
  /** Whether "Step N of M" counts it. */
  counted: boolean
}

const STEP_META: Record<OnboardingStepID, Omit<OnboardingStepMeta, "id">> = {
  terms: { label: "Terms & privacy", required: true, counted: true },
  template: { label: "Your agent", required: false, counted: true },
  "ct-tools": { label: "Your AI tools", required: false, counted: true },
  "ct-brief": { label: "Project brief", required: false, counted: true },
  "ct-connect": { label: "Connect", required: false, counted: true },
  "ct-verify": { label: "Try it", required: false, counted: true },
  done: { label: "Finish", required: false, counted: false },
}

export function buildOnboardingSteps(input: {
  mode: OnboardingMode
  template: boolean
  /**
   * A paid-ad visitor's promise (DITTO-2748): after the Terms they walk that
   * ad's cross-tool setup.
   */
  crossTool?: CrossToolIntent | null
}): OnboardingStepMeta[] {
  const ids: OnboardingStepID[] =
    input.mode === "terms-only"
      ? ["terms"]
      : input.template
        ? ["terms", "template"]
        : input.crossTool
          ? ["terms", ...crossToolStepIDs(input.crossTool), "done"]
          : []
  return ids.map((id) => ({ id, ...STEP_META[id] }))
}

/**
 * Where `current` sits in the numbered steps.
 */
export function stepProgress(
  steps: OnboardingStepMeta[],
  current: OnboardingStepID | null
): { index: number; total: number; extra: boolean } {
  const total = steps.filter((step) => step.counted).length
  const at = steps.findIndex((step) => step.id === current)
  const reached = steps.slice(0, at + 1).filter((step) => step.counted).length
  return {
    index: Math.max(0, Math.min(total - 1, reached - 1)),
    total,
    extra: at >= 0 && !steps[at].counted,
  }
}

// ---------------------------------------------------------------------------
// Return paths

/** Only app-internal paths, never back into onboarding or auth itself. */
export function safeReturnPath(value: string | null | undefined): string {
  const path = (value ?? "").trim()
  if (!path.startsWith("/") || path.startsWith("//")) return "/"
  if (
    path.startsWith("/onboarding") ||
    path.startsWith("/login") ||
    path.startsWith("/signup")
  ) {
    return "/"
  }
  return path.slice(0, 512)
}
