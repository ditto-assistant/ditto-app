// The lease only identifies an owner-authenticated native connection. It never
// contains OmniSynth's localhost bearer token, which stays in Electron main.
let current:
  | { uid: string; lease: string; apiBase: string; account: () => string }
  | undefined

export function setDesktopMusicLease(
  uid: string,
  lease: string,
  apiBase: string,
  account: () => string
): void {
  current = { uid, lease, apiBase, account }
}

export function clearDesktopMusicLease(uid: string): void {
  if (current?.uid === uid) current = undefined
}

export function desktopMusicLease(apiBase: string, uid?: string): string {
  return current &&
    current.apiBase === apiBase &&
    current.account() === current.uid &&
    (!uid || current.uid === uid)
    ? current.lease
    : ""
}

export function withDesktopMusicMetadata(
  metadata: Record<string, unknown> | undefined,
  apiBase: string,
  uid?: string
): Record<string, unknown> | undefined {
  const lease = desktopMusicLease(apiBase, uid)
  // Never carry a stale lease forwarded in old queued-message metadata.
  const { desktopToolsLease: _previous, ...rest } = metadata ?? {}
  return lease
    ? { ...rest, desktopToolsLease: lease }
    : Object.keys(rest).length
      ? rest
      : undefined
}
