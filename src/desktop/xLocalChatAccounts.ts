import { createSignal } from "solid-js"
import {
  type XLocalConnectedAccountHint,
  xLocalConnectedAccountHints,
  type XLocalStatus,
} from "@/lib/xLocalAuth"

/**
 * The X accounts connected in this Ditto Desktop, for the signed-in Ditto
 * account (FLAG_X_LOCAL_CONNECTED_ACCOUNTS). XLocalChatAccountsController
 * publishes them; the composer's @ Apps list reads them reactively and each
 * chat turn carries them as `localConnectedAccounts` so the backend's
 * list_connected_accounts can list them. Public metadata only: the x.com
 * session itself never leaves Electron main.
 */
type Published = {
  readonly uid: string
  readonly accounts: readonly XLocalConnectedAccountHint[]
}

// The value lives in a plain variable so synchronous readers (the HTTP and
// WebSocket send paths, a read right after a Settings disconnect) see a write
// at once; Solid 2 applies signal writes made outside a batch only at the
// next flush. The signal is a version tick that makes reactive readers (the
// composer's @ Apps list) recompute.
let published: Published | undefined
// Counts every publication and clear, so a status read that started before a
// newer one (a Settings disconnect while the read was in flight) can tell it
// is stale.
let revision = 0
const [version, setVersion] = createSignal(0)

function setPublished(next: Published | undefined): void {
  published = next
  revision += 1
  setVersion((value) => value + 1)
}

/** Changes whenever what chat sees is published or cleared. */
export function xLocalChatAccountsRevision(): number {
  return revision
}

// The signed-in Ditto account the controller publishes for, while the flag is
// on; undefined otherwise, so a status read elsewhere publishes nothing.
let activeUid: string | undefined

export function setXLocalChatAccountsOwner(uid: string | undefined): void {
  activeUid = uid
}

/**
 * A fresh X status read anywhere in the app (Settings connect, disconnect or
 * policy change) updates what chat sees at once, instead of waiting for the
 * controller's next read. No-op while the flag is off.
 */
export function noteXLocalStatusForChat(status: XLocalStatus): void {
  if (!activeUid) return
  publishXLocalChatAccounts(activeUid, xLocalConnectedAccountHints(status))
}

export function publishXLocalChatAccounts(
  uid: string,
  accounts: readonly XLocalConnectedAccountHint[]
): void {
  setPublished(accounts.length ? { uid, accounts } : undefined)
}

export function clearXLocalChatAccounts(uid?: string): void {
  if (published && (!uid || published.uid === uid)) setPublished(undefined)
}

/**
 * The published accounts for the signed-in uid. No uid (signed out, or a
 * caller that does not know who is sending) reads none, so one account's
 * Desktop X session is never offered or sent under another.
 */
export function xLocalChatAccounts(
  uid: string | undefined
): readonly XLocalConnectedAccountHint[] {
  void version()
  const current = published
  if (!uid || !current || current.uid !== uid) return []
  return current.accounts
}

/**
 * Queued (WebSocket) turn metadata with this Desktop's X accounts, replacing
 * any carried over from an earlier message so a disconnected account is never
 * re-sent.
 */
export function withXLocalChatAccountsMetadata(
  metadata: Record<string, unknown> | undefined,
  uid: string | undefined
): Record<string, unknown> | undefined {
  const accounts = xLocalChatAccounts(uid)
  const rest = withoutXLocalChatAccountsMetadata(metadata)
  return accounts.length
    ? { ...rest, localConnectedAccounts: [...accounts] }
    : rest
}

/** Turn metadata with any carried-over Desktop X accounts removed. */
export function withoutXLocalChatAccountsMetadata(
  metadata: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  const { localConnectedAccounts: _previous, ...rest } = metadata ?? {}
  return Object.keys(rest).length ? rest : undefined
}
