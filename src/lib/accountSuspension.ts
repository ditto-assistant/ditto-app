import { createSignal } from "solid-js"

export const ACCOUNT_SUSPENDED_CODE = "account_suspended"
export const ACCOUNT_SUSPENSION_SUPPORT_EMAIL = "support@heyditto.ai"

export type AccountSuspension = {
  reason: string
  supportEmail: string
}

const [accountSuspension, setAccountSuspension] =
  createSignal<AccountSuspension | null>(null)

export { accountSuspension }

export function clearAccountSuspension() {
  setAccountSuspension(null)
}

export function reportAccountSuspension(suspension: AccountSuspension) {
  setAccountSuspension(suspension)
}

export function parseAccountSuspensionPayload(
  status: number,
  payload: unknown
): AccountSuspension | null {
  if (status !== 423 || !isRecord(payload)) return null

  const error = isRecord(payload.error) ? payload.error : null
  const code = stringValue(payload.code) ?? stringValue(error?.code)
  if (code !== ACCOUNT_SUSPENDED_CODE) return null

  const reason =
    stringValue(payload.reason) ??
    stringValue(error?.reason) ??
    stringValue(payload.message) ??
    stringValue(error?.message) ??
    "Please contact support for more information."

  // Support is intentionally pinned to Ditto's public address. A malformed or
  // compromised API response must never turn this security notice into an
  // arbitrary mail link.
  return {
    reason,
    supportEmail: ACCOUNT_SUSPENSION_SUPPORT_EMAIL,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function stringValue(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}
