import { type Accessor, createEffect } from "solid-js"
import { reportFlagExposure, type RolloutVariant } from "@/api/featureRollouts"

const RETRY_DELAY_MS = 15_000
const MAX_ATTEMPTS = 4

// `uid|flag` reported, or being reported, by this page.
const reported = new Set<string>()

async function report(
  uid: string,
  flag: string,
  variant: RolloutVariant
): Promise<void> {
  const key = `${uid}|${flag}`
  if (reported.has(key)) return
  reported.add(key)
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const outcome = await reportFlagExposure(flag, uid, variant).catch(
      () => "retry" as const
    )
    if (outcome === "done") return
    if (attempt < MAX_ATTEMPTS)
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS))
  }
  // Given up for now: the next time the feature is reached tries again.
  reported.delete(key)
}

/**
 * Reports that `uid` got to the point where a flagged feature shows, so a
 * percentage rollout's results can compare the people the feature could have
 * affected (backend docs/feature-exposure.md, "Percentage rollouts").
 *
 * Call it in both halves, with one rule for both: `reached` is what the app did
 * there, "treatment" when it showed the feature and "control" when it would
 * have but the flag is off, and `undefined` until then. Read the half with
 * `useCachedRolloutHalf`. Sent once per account and page, while the page is
 * visible; the server keeps the first.
 */
export function useFlagExposure(
  flag: string,
  uid: Accessor<string | undefined>,
  reached: Accessor<RolloutVariant | undefined>
): void {
  createEffect(
    () => ({ account: uid(), variant: reached() }),
    ({ account, variant }) => {
      if (!account || !variant) return
      const send = () => {
        if (document.visibilityState !== "visible") return
        document.removeEventListener("visibilitychange", send)
        void report(account, flag, variant)
      }
      document.addEventListener("visibilitychange", send)
      send()
      return () => document.removeEventListener("visibilitychange", send)
    }
  )
}

/** Tests only: forget every report. */
export function resetFlagExposuresForTests(): void {
  reported.clear()
}
