// Holds the active turn-scoped Desktop Obsidian relay lease for the signed-in
// account. Never carries local vault paths or credentials to the browser.
let current:
  | { uid: string; lease: string; apiBase: string; account: () => string }
  | undefined

export function setDesktopObsidianLease(
  uid: string,
  lease: string,
  apiBase: string,
  account: () => string
): void {
  current = { uid, lease, apiBase, account }
}

export function clearDesktopObsidianLease(uid: string): void {
  if (current?.uid === uid) current = undefined
}

export function desktopObsidianLease(apiBase: string, uid?: string): string {
  return current &&
    current.apiBase === apiBase &&
    current.account() === current.uid &&
    (!uid || current.uid === uid)
    ? current.lease
    : ""
}

export function withDesktopObsidianMetadata(
  metadata: Record<string, unknown> | undefined,
  apiBase: string,
  uid?: string
): Record<string, unknown> | undefined {
  const lease = desktopObsidianLease(apiBase, uid)
  // Never forward a stale lease carried from an earlier queued message.
  const { desktopObsidianLease: _previous, ...rest } = metadata ?? {}
  return lease
    ? { ...rest, desktopObsidianLease: lease }
    : Object.keys(rest).length
      ? rest
      : undefined
}
