import { sha256 } from "@noble/hashes/sha2"
import { bytesToHex } from "@noble/hashes/utils"
import { createSignal } from "solid-js"
import type { Connection } from "@/api/connectors"
import type { Session } from "@/api/sessions"

// A display preference only. Never use a label as a send target, bot flag,
// tool permission or instruction to reply.
const [revision, refresh] = createSignal(0)

export function telegramContact(
  uid: string | undefined,
  session: Session,
  connections: readonly Connection[]
) {
  const meta = session.metadata
  const peer = meta?.threadId?.match(/^user:([1-9]\d*)$/)?.[1]
  if (
    !uid ||
    !session.id ||
    session.type !== "external" ||
    meta?.provider !== "telegram" ||
    !peer ||
    [meta.connectorThreadKind, meta.threadKind].some(
      (kind) => kind && kind !== "dm"
    )
  )
    return

  // The native Telegram session is keyed by provider and peer. It cannot
  // distinguish two logins, so never choose the first or default account.
  const accounts = connections.filter((c) => c.provider === "telegram")
  const account = accounts[0]
  if (
    accounts.length !== 1 ||
    !account?.id ||
    !account.accountBinding ||
    account.status !== "active" ||
    account.needsReconnect ||
    !account.capabilities?.canSend ||
    account.capabilities.sendMode !== "user" ||
    [meta.connectionId, meta.connectionID].some(
      (id) => id && id !== account.id
    ) ||
    (meta.accountBinding && meta.accountBinding !== account.accountBinding)
  )
    return
  const key =
    "ditto:telegram-ai:" +
    JSON.stringify([
      uid,
      session.kgID ?? "",
      account.id,
      account.accountBinding,
      peer,
      session.id,
    ])
  return {
    peer,
    account: account.displayName || account.name || "Telegram",
    uid,
    // Derive the same opaque preference on each device. Only the digest
    // belongs in the user profile, never the peer ID or account binding.
    digest: bytesToHex(sha256(key)),
    legacyKey: key,
    localOnly() {
      revision()
      try {
        return localStorage.getItem(key) === "1"
      } catch {
        return false
      }
    },
    forgetLocal() {
      try {
        localStorage.removeItem(key)
        refresh((n) => n + 1)
      } catch {
        // Account preferences remain usable with browser storage disabled.
      }
    },
  }
}

export type TelegramContact = NonNullable<ReturnType<typeof telegramContact>>
