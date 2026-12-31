// Kept apart from index.ts so a caller that only routes a deep link does not
// pull in the capability manifest (DITTO-2802).

export type CapabilityDeepLinkTarget =
  | { type: "settings-tab"; tab: string }
  /** A page inside the app shell, for `parsePathToView`. */
  | { type: "view"; path: string }
  | { type: "unknown"; path: string }

/**
 * Parse a capability `deepLink` into a navigation intent. Pure string parsing —
 * the consumer maps `settings-tab` onto `setSettingsSurfaceTab` /
 * `normalizeSettingsSurfaceTab` so this module stays free of app state.
 */
export function parseCapabilityDeepLink(
  deepLink: string | undefined
): CapabilityDeepLinkTarget | null {
  if (!deepLink) return null
  const settingsMatch = deepLink.match(
    /^\/(?:settings|ai|connections)\/([\w-]+)$/
  )
  if (settingsMatch) return { type: "settings-tab", tab: settingsMatch[1] }
  if (deepLink === "/friends") return { type: "settings-tab", tab: "friends" }
  if (deepLink === "/chat/archive")
    return { type: "settings-tab", tab: "archived" }
  if (/^\/(?:files|memories)(?:\/|$)/.test(deepLink))
    return { type: "view", path: deepLink }
  return { type: "unknown", path: deepLink }
}
