/**
 * Back-compat shim. Theme is now one axis of the unified appearance model
 * (see `appearance-provider.tsx`). `ThemeProvider` aliases `AppearanceProvider`
 * and `useTheme` projects the theme/effectiveTheme/setTheme surface that
 * existing consumers (DesktopLayout, SendMessage, Settings) rely on.
 */
import {
  AppearanceProvider,
  useAppearance,
} from "@/components/appearance-provider"
import type { Theme } from "@/lib/appearance"

export const ThemeProvider = AppearanceProvider

export const useTheme = () => {
  const appearance = useAppearance()
  return {
    theme: () => appearance.appearance().theme,
    effectiveTheme: appearance.effectiveTheme,
    setTheme: (theme: Theme) => appearance.setAppearance({ theme }),
  }
}
