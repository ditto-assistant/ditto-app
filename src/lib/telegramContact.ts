import { createSignal } from "solid-js"
import type { Connection } from "@/api/connectors"
import type { Session } from "@/api/sessions"

// A browser preference only. Never use a label as a send target, bot flag,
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
    labelled() {
      revision()
      try {
        return localStorage.getItem(key) === "1"
      } catch {
        return false
      }
    },
    toggle() {
      try {
        if (localStorage.getItem(key) === "1") localStorage.removeItem(key)
        else localStorage.setItem(key, "1")
        refresh((n) => n + 1)
        return true
      } catch {
        return false
      }
    },
  }
}
