/**
 * The parsed address, or undefined when it isn't a valid one. Use it instead of
 * `URL.canParse`: Safari has that since 17, and the iOS app installs from 15.
 */
export function parseUrl(value: string, base?: string): URL | undefined {
  try {
    return new URL(value, base)
  } catch {
    return undefined
  }
}
