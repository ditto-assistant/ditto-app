/**
 * Back-compat shim. Font size is now part of the unified appearance model
 * (see `components/appearance-provider.tsx`). `FontSizeProvider` is a passthrough
 * — `AppearanceProvider` (aliased as `ThemeProvider`, mounted above it) owns the
 * state and applies the CSS variable. `useFontSize` projects the
 * fontSize/setFontSize surface existing consumers (ChatMessage, Settings) use.
 */

import { useAppearance } from "@/components/appearance-provider"
import type { FontSize } from "@/lib/appearance"
import type { JSX } from "@solidjs/web"

export const FontSizeProvider = (props: { children: JSX.Element }) =>
  props.children as unknown as JSX.Element

export const useFontSize = () => {
  const appearance = useAppearance()
  return {
    fontSize: () => appearance.appearance().fontSize,
    setFontSize: (size: FontSize) =>
      appearance.setAppearance({ fontSize: size }),
  }
}

/** @public - Used by ChatMessage, SubscriptionTabContent */
export default useFontSize
