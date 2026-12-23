import { SN118_NETUID } from "@/lib/chainGamma/chainCodec"
import type {
  DittoDesktopGammaBalance,
  DittoDesktopGammaKeyStatus,
  DittoDesktopGammaWalletAPI,
} from "@/types/desktop"
import type {
  DesktopLocalEngine,
  DesktopLocalEnvironment,
} from "@/types/desktopCapabilities"

/**
 * The "Ditto Router (gamma)" engine of the local-first shell (DITTO-2803,
 * Gamma Integration Standard V1.3 §4a): a payment hotkey on this computer
 * that has spent gamma at Ditto's SN118 service, used with btauth/1
 * signatures only. No Ditto account, sign-in or API key.
 */

export const GAMMA_ENGINE_ID = "gamma"
export const GAMMA_INSUFFICIENT_BALANCE = "insufficient_balance"

export const GAMMA_ENGINE: DesktopLocalEngine = {
  id: GAMMA_ENGINE_ID,
  kind: "gamma",
  provider: "ditto-router",
  label: "Ditto Router (gamma)",
  badge: "Ditto Router (gamma)",
  detail: "Paid from your hotkey's gamma on SN118, no sign-in",
}

export function gammaWallet(): DittoDesktopGammaWalletAPI | undefined {
  if (typeof window === "undefined") return undefined
  return window.dittoDesktop?.bittensor?.gammaWallet
}

/** Whether a decimal USD string is strictly positive. */
export function isPositiveUsd(value: string | null | undefined): boolean {
  if (typeof value !== "string" || !/^-?\d+(\.\d+)?$/.test(value)) return false
  if (value.startsWith("-")) return false
  return /[1-9]/.test(value)
}

export const isGammaFunded = (
  balance: DittoDesktopGammaBalance | null | undefined
) => isPositiveUsd(balance?.remaining_usd)

/** "$3.75" or "-$1.23"; balances are decimal strings and stay strings. */
export function formatGammaUsd(value: string): string {
  const unsigned = value.startsWith("-") ? value.slice(1) : value
  // "-0" and "-0.00" are zero, not an overdraft.
  const negative = unsigned !== value && /[1-9]/.test(unsigned)
  const [whole, fraction = ""] = unsigned.split(".")
  const cents = (fraction + "00").slice(0, 2)
  const rest = fraction.slice(2).replace(/0+$/, "")
  return `${negative ? "-" : ""}$${whole}.${cents}${rest}`
}

/**
 * The shell's engine list with the gamma engine added. Source priority is
 * the runtime's (claude CLI → codex CLI → env keys → Ollama → $1 trial) and
 * stays unchanged: an unfunded gamma engine is offered last, for whoever
 * picks it. A funded hotkey is money the person already put in, so it goes
 * just before the $1 free trial and replaces the trial as the default; the
 * person's own CLIs, keys and Ollama still come first.
 */
export function withGammaEngine(
  env: DesktopLocalEnvironment | null,
  funded: boolean
): { engines: DesktopLocalEngine[]; recommendedEngineId: string } | null {
  if (!env) return null
  const engines = env.engines.filter((e) => e.id !== GAMMA_ENGINE_ID)
  let recommendedEngineId = env.recommendedEngineId
  if (!funded) {
    engines.push(GAMMA_ENGINE)
  } else {
    const trial = engines.findIndex((e) => e.kind === "free-trial")
    engines.splice(trial < 0 ? engines.length : trial, 0, GAMMA_ENGINE)
    const recommended = env.engines.find((e) => e.id === recommendedEngineId)
    if (!recommended || recommended.kind === "free-trial")
      recommendedEngineId = GAMMA_ENGINE_ID
  }
  return { engines, recommendedEngineId }
}

// Placeholders the person replaces, never `<...>` (a shell reads those as
// redirection), as in src/lib/chainGamma/btcli.ts.
const TAO_PLACEHOLDER = "TAO_AMOUNT"
const GAMMA_PLACEHOLDER = "GAMMA_AMOUNT"
const SAFE = /^[A-Za-z0-9._-]{1,64}$/

export interface GammaFundingCommands {
  mint: string
  spend: string
  /** The Desktop-made key is not in btcli, which must sign the spend. */
  spendNeedsBtcliHotkey: boolean
}

/**
 * The two btcli steps that fund the hotkey: mint gamma into its deposit
 * (signed by the person's coldkey), then spend it at Ditto's publisher
 * hotkey (signed by the hotkey itself). Desktop never signs either.
 */
export function gammaFundingCommands(
  status: Pick<DittoDesktopGammaKeyStatus, "address" | "btcli" | "source">,
  publisher: string | null
): GammaFundingCommands | null {
  const address = status.address
  if (!address || !SAFE.test(address)) return null
  const names =
    status.btcli &&
    SAFE.test(status.btcli.wallet) &&
    SAFE.test(status.btcli.hotkey)
      ? status.btcli
      : null
  const service =
    publisher && SAFE.test(publisher) ? publisher : "SERVICE_HOTKEY"
  const signer = names
    ? `--wallet-name ${names.wallet} -H ${names.hotkey}`
    : `-H ${address}`
  return {
    mint: `btcli gamma mint --netuid ${SN118_NETUID} --hotkey ${address} --amount-tao ${TAO_PLACEHOLDER}`,
    spend: `btcli gamma spend --netuid ${SN118_NETUID} --service-hotkey ${service} --amount-gamma ${GAMMA_PLACEHOLDER} ${signer}`,
    spendNeedsBtcliHotkey: status.source !== "btcli",
  }
}
