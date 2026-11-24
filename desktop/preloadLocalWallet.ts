import { ipcRenderer } from "electron"

// The channel name is repeated from localWallet.ts: the preload bundle must
// not import main-process code.
const CHANNEL = "desktop:local-wallet"
type WalletCode = "unavailable" | "refused" | "missing" | "failed"
type WalletResult<T> = { ok: true; value: T } | { ok: false; code: WalletCode }

// "unauthorized" (a sender main refuses) and anything unexpected read as
// "failed".
const CODES = new Set<string>(["unavailable", "refused", "missing", "failed"])
const SS58 = /^[1-9A-HJ-NP-Za-km-z]{46,48}$/
const SIGNATURE = /^0x[0-9a-fA-F]{128}$/

function result<T>(
  raw: unknown,
  valid: (value: unknown) => value is T
): WalletResult<T> {
  const record =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  if (record.ok === true && valid(record.value))
    return { ok: true, value: record.value }
  const code =
    typeof record.code === "string" && CODES.has(record.code)
      ? (record.code as WalletCode)
      : "failed"
  return { ok: false, code }
}

const isAddress = (value: unknown): value is string =>
  typeof value === "string" && SS58.test(value)
const isSignature = (value: unknown): value is string =>
  typeof value === "string" && SIGNATURE.test(value)

/**
 * Desktop instant start's key on this computer (DITTO-3077). Results are
 * plain objects because contextBridge copies only an Error's message.
 */
export const localWalletPreload = Object.freeze({
  async status(): Promise<{
    available: boolean
    hasWallet: boolean
    freshInstall: boolean
  }> {
    const raw = (await ipcRenderer.invoke(CHANNEL, "status")) as {
      ok?: unknown
      value?: Record<string, unknown>
    } | null
    const value = raw?.ok === true ? raw.value : undefined
    return {
      available: value?.available === true,
      hasWallet: value?.hasWallet === true,
      freshInstall: value?.freshInstall === true,
    }
  },
  async address(): Promise<WalletResult<string>> {
    return result(await ipcRenderer.invoke(CHANNEL, "address"), isAddress)
  },
  async signChallenge(message: string): Promise<WalletResult<string>> {
    if (typeof message !== "string") {
      return { ok: false, code: "failed" }
    }
    return result(
      await ipcRenderer.invoke(CHANNEL, "sign-challenge", message),
      isSignature
    )
  },
})
