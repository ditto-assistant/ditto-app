// The Spaces this person opened last on this device, newest first. The server
// keeps no such list, so the switcher remembers it here, per account.

const KEY_PREFIX = "ditto:recent-spaces"
const MAX = 8

const storageKey = (uid: string) => `${KEY_PREFIX}:${encodeURIComponent(uid)}`

export function getRecentSpaces(uid: string | undefined): string[] {
  if (!uid) return []
  try {
    const stored: unknown = JSON.parse(
      localStorage.getItem(storageKey(uid)) ?? "[]"
    )
    if (!Array.isArray(stored)) return []
    return stored
      .filter((alias): alias is string => typeof alias === "string")
      .slice(0, MAX)
  } catch {
    return []
  }
}

export function rememberSpace(uid: string | undefined, alias: string): void {
  if (!uid || !alias) return
  const recent = getRecentSpaces(uid)
  if (recent[0] === alias) return
  try {
    localStorage.setItem(
      storageKey(uid),
      JSON.stringify(
        [alias, ...recent.filter((other) => other !== alias)].slice(0, MAX)
      )
    )
  } catch {
    // Storage can be full or blocked; the switcher works without recents.
  }
}
