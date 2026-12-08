import type { Accessor } from "solid-js"
import { FLAG_ANDROID_RENDERING_STABILITY } from "@/api/features"
import * as featureHooks from "@/hooks/useFeatures"

/**
 * Runtime mirror of the off-by-default `android_rendering_stability` feature
 * flag for non-component listeners mounted at the app/shell boundary
 * (`App.tsx` visualViewport handler, `nativeKeyboardMotion.ts`).
 *
 * Defaults to `false` (fail-closed). `Shell.tsx` synchronizes it from
 * `useFeature(FLAG_ANDROID_RENDERING_STABILITY)` and resets it to
 * `false` on cleanup.
 */
let androidRenderingStabilityEnabled = false
const listeners = new Set<(enabled: boolean) => void>()

export function useAndroidRenderingStability(): Accessor<boolean> {
  try {
    const reader = featureHooks.useCachedFeature
    if (typeof reader === "function") {
      return reader(FLAG_ANDROID_RENDERING_STABILITY)
    }
  } catch {
    // Partial test mocks of `@/hooks/useFeatures` that omit `useCachedFeature`
    // fail closed so unrelated test suites retain default-off behavior.
  }
  return () => false
}

export function isAndroidRenderingStabilityEnabled(): boolean {
  return androidRenderingStabilityEnabled
}

export function setAndroidRenderingStabilityEnabled(enabled: boolean): void {
  const next = enabled === true
  if (next === androidRenderingStabilityEnabled) return
  androidRenderingStabilityEnabled = next
  for (const listener of listeners) {
    listener(next)
  }
}

export function subscribeAndroidRenderingStability(
  listener: (enabled: boolean) => void
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
