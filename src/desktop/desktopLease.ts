/**
 * Holds one turn-scoped Desktop relay lease for the signed-in account, sent as
 * `key` with a message. Never carries local paths or credentials.
 */
export function createDesktopLease(key: string) {
  let current:
    | { uid: string; lease: string; apiBase: string; account: () => string }
    | undefined

  const get = (apiBase: string, uid?: string): string =>
    current &&
    current.apiBase === apiBase &&
    current.account() === current.uid &&
    (!uid || current.uid === uid)
      ? current.lease
      : ""

  return {
    set(
      uid: string,
      lease: string,
      apiBase: string,
      account: () => string
    ): void {
      current = { uid, lease, apiBase, account }
    },
    clear(uid: string): void {
      if (current?.uid === uid) current = undefined
    },
    get,
    withMetadata(
      metadata: Record<string, unknown> | undefined,
      apiBase: string,
      uid?: string
    ): Record<string, unknown> | undefined {
      const lease = get(apiBase, uid)
      // Never forward a stale lease carried from an earlier queued message.
      const { [key]: _previous, ...rest } = metadata ?? {}
      return lease
        ? { ...rest, [key]: lease }
        : Object.keys(rest).length
          ? rest
          : undefined
    },
  }
}
