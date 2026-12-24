import { ipcRenderer } from "electron"

// The channel name is repeated from gammaWallet.ts: the preload bundle must
// not import main-process code.
const CHANNEL = "desktop:gamma-wallet"

type GammaCode =
  | "unavailable"
  | "missing"
  | "refused"
  | "unsupported"
  | "cancelled"
  | "offline"
  | "failed"
type GammaResult<T> = { ok: true; value: T } | { ok: false; code: GammaCode }

// "unauthorized" (a sender main refuses) and anything unexpected read as
// "failed".
const CODES = new Set<string>([
  "unavailable",
  "missing",
  "refused",
  "unsupported",
  "cancelled",
  "offline",
  "failed",
])
const SS58 = /^[1-9A-HJ-NP-Za-km-z]{46,48}$/
const DECIMAL = /^-?\d{1,15}(\.\d{1,18})?$/
const NAME = /^[A-Za-z0-9._-]{1,64}$/

type KeyStatus = {
  available: boolean
  hasKey: boolean
  address: string | null
  cryptoType: "ed25519" | "sr25519" | null
  source: "desktop" | "btcli" | null
  btcli: { wallet: string; hotkey: string } | null
}
type Services = {
  netuid: number
  publisher: string
  inferenceBase: string
  balanceUrl: string
  defaultModel: string | null
}
type Balance = {
  hotkey: string
  credited_usd: string
  used_usd: string
  remaining_usd: string
}
type RouterResponse = { status: number; contentType: string; body: string }

function result<T>(
  raw: unknown,
  read: (value: unknown) => T | null
): GammaResult<T> {
  const record =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  if (record.ok === true) {
    const value = read(record.value)
    if (value !== null) return { ok: true, value }
  }
  const code =
    typeof record.code === "string" && CODES.has(record.code)
      ? (record.code as GammaCode)
      : "failed"
  return { ok: false, code }
}

const obj = (value: unknown) =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : null

function readStatus(value: unknown): KeyStatus | null {
  const v = obj(value)
  if (!v) return null
  const btcli = obj(v.btcli)
  return {
    available: v.available === true,
    hasKey: v.hasKey === true,
    address:
      typeof v.address === "string" && SS58.test(v.address) ? v.address : null,
    cryptoType:
      v.cryptoType === "ed25519" || v.cryptoType === "sr25519"
        ? v.cryptoType
        : null,
    source: v.source === "desktop" || v.source === "btcli" ? v.source : null,
    btcli:
      btcli &&
      typeof btcli.wallet === "string" &&
      NAME.test(btcli.wallet) &&
      typeof btcli.hotkey === "string" &&
      NAME.test(btcli.hotkey)
        ? { wallet: btcli.wallet, hotkey: btcli.hotkey }
        : null,
  }
}

const readAddress = (value: unknown) =>
  typeof value === "string" && SS58.test(value) ? value : null

function readServices(value: unknown): Services | null {
  const v = obj(value)
  if (
    !v ||
    typeof v.netuid !== "number" ||
    typeof v.publisher !== "string" ||
    !SS58.test(v.publisher) ||
    typeof v.inferenceBase !== "string" ||
    typeof v.balanceUrl !== "string"
  )
    return null
  return {
    netuid: v.netuid,
    publisher: v.publisher,
    inferenceBase: v.inferenceBase,
    balanceUrl: v.balanceUrl,
    defaultModel: typeof v.defaultModel === "string" ? v.defaultModel : null,
  }
}

function readBalance(value: unknown): Balance | null {
  const v = obj(value)
  if (
    !v ||
    typeof v.hotkey !== "string" ||
    ![v.credited_usd, v.used_usd, v.remaining_usd].every(
      (d) => typeof d === "string" && DECIMAL.test(d)
    )
  )
    return null
  return {
    hotkey: v.hotkey,
    credited_usd: v.credited_usd as string,
    used_usd: v.used_usd as string,
    remaining_usd: v.remaining_usd as string,
  }
}

function readResponse(value: unknown): RouterResponse | null {
  const v = obj(value)
  if (!v || typeof v.status !== "number" || typeof v.body !== "string")
    return null
  return {
    status: v.status,
    contentType: typeof v.contentType === "string" ? v.contentType : "",
    body: v.body,
  }
}

/**
 * Ditto Desktop's gamma payment hotkey (DITTO-2803, V1.3 §4a). Main signs;
 * this bridge only forwards named operations and shape-checks answers.
 */
export const gammaWalletPreload = Object.freeze({
  async status(): Promise<GammaResult<KeyStatus>> {
    return result(await ipcRenderer.invoke(CHANNEL, "status"), readStatus)
  },
  async address(): Promise<GammaResult<string>> {
    return result(await ipcRenderer.invoke(CHANNEL, "address"), readAddress)
  },
  async services(): Promise<GammaResult<Services>> {
    return result(await ipcRenderer.invoke(CHANNEL, "services"), readServices)
  },
  async balance(): Promise<GammaResult<Balance>> {
    return result(await ipcRenderer.invoke(CHANNEL, "balance"), readBalance)
  },
  /** Opens main's native chooser; the renderer never names the file. */
  async importBtcliHotkey(): Promise<GammaResult<KeyStatus>> {
    return result(await ipcRenderer.invoke(CHANNEL, "import-btcli"), readStatus)
  },
  /** One btauth/1-signed request to an allowlisted Ditto Router route. */
  async request(request: {
    method: string
    url: string
    body?: string
    sessionId?: string
  }): Promise<GammaResult<RouterResponse>> {
    if (
      !request ||
      typeof request.method !== "string" ||
      typeof request.url !== "string" ||
      (request.body !== undefined && typeof request.body !== "string") ||
      (request.sessionId !== undefined && typeof request.sessionId !== "string")
    )
      return { ok: false, code: "refused" }
    return result(
      await ipcRenderer.invoke(CHANNEL, "request", {
        method: request.method,
        url: request.url,
        ...(request.body !== undefined ? { body: request.body } : {}),
        ...(request.sessionId !== undefined
          ? { sessionId: request.sessionId }
          : {}),
      }),
      readResponse
    )
  },
})
