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
  let reader: typeof featureHooks.useCachedFeature | undefined
  try {
    reader = featureHooks.useCachedFeature
  } catch {
    // Partial Vitest mocks of `@/hooks/useFeatures` throw when reading an
    // omitted export; fail closed so unrelated test suites keep default-off
    // behavior while runtime errors from `useCachedFeature` itself propagate.
    return () => false
  }
  if (typeof reader === "function") {
    return reader(FLAG_ANDROID_RENDERING_STABILITY)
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
