/**
 * Binds the settings registry to the app's real providers.
 *
 * Kept separate from `registry.ts` so the registry stays plain data (and plain
 * to test), while this file owns the Solid context wiring. Same defensive shape
 * as `useGenUIFileHost`: rendered outside the provider stack it degrades to a
 * host that reads defaults and applies nothing, rather than throwing and taking
 * a whole surface down.
 */

import type { SettingsHost } from "@/a2ui/settings/registry"
import { useAppearance } from "@/components/appearance-provider"
import { useEnterKeyBehavior } from "@/hooks/useEnterKeyBehavior"
import { DEFAULT_APPEARANCE } from "@/lib/appearance"

/** Reads defaults, changes nothing. */
const INERT_HOST: SettingsHost = {
  appearance: () => DEFAULT_APPEARANCE,
  setAppearance: () => {},
  enterKeyBehavior: () => "send",
  setEnterKeyBehavior: () => {},
}

export function useSettingsHost(): SettingsHost {
  // Solid runs a component body once, so reading context in try/catch is safe.
  try {
    const appearance = useAppearance()
    const enter = useEnterKeyBehavior()
    return {
      appearance: () => appearance.appearance(),
      setAppearance: (patch) => appearance.setAppearance(patch),
      enterKeyBehavior: () => enter.enterKeyBehavior(),
      setEnterKeyBehavior: (value) => enter.setEnterKeyBehavior(value),
    }
  } catch {
    return INERT_HOST
  }
}
