/**
 * Pay with TAO (DITTO-2803, backend pkg/api/v5 chain gamma) in the simulator.
 *
 *   GET    /api/v5/chain-gamma/status      → the account's payment keys and credits
 *   POST   /api/v5/chain-gamma/refresh     → the same status (nothing new on chain)
 *   GET    /api/v5/chain-gamma/quote       → what a mint of `amountRao` (TAO) or
 *                                            `amountAlpha` (staked $DITTO) would credit
 *   DELETE /api/v5/chain-gamma/keys/:keyID → unlink a payment key
 *
 * As the backend, every endpoint answers 404 while `chain_gamma_credits` is
 * off (turn it off with `window.__dittoSimulator.setFlags`), which the card
 * reads as "hidden". The simulator has no chain: the status reports the chain
 * as reachable with no linked keys, and quotes use a fixed fixture rate so a
 * typed amount shows a price. That rate is not a market price.
 */
import type { ChainGammaStatus } from "@/api/chainGamma"
import { simulatorFlagOn } from "../simulatorFlags"
import { failure, noContent, reply, route, type SimulatorRoute } from "./router"

export const CHAIN_GAMMA_FLAG = "chain_gamma_credits"

const BASE = "/api/v5/chain-gamma"
const UNITS = 1_000_000_000n
const DEFAULT_SCAN_BLOCK = 5_120_000
/** Fixture rate: credit (1e9 units per $1) per TAO, before the mint's spread. */
export const SIMULATOR_GAMMA_PER_TAO = 400n * UNITS
/** The share of a mint the chain credits after its spread, in basis points. */
const MINT_BPS = 9_950n

/**
 * One step in a scripted `POST /api/v5/chain-gamma/refresh` sequence:
 * - `"lagging"`: answers the current status unchanged (backend hasn't scanned the spend yet)
 * - `"rate_limited"`: answers 429 `chain_gamma_rate_limited` with `retryAfterMs`
 * - `{ creditUnits, keyAddress?, block? }`: credits `creditUnits`, clears the
 *   spent deposit on the matching key, advances `lastScanBlock`, and answers
 *   the updated status.
 */
export type ChainGammaRefreshStep =
  | "lagging"
  | "rate_limited"
  | {
      creditUnits: bigint
      keyAddress?: string
      block?: number
    }

let keys: ChainGammaStatus["keys"] = []
let creditedUnits = 0n
let lastScanBlock: number | null = DEFAULT_SCAN_BLOCK
let refreshScript: ChainGammaRefreshStep[] = []

export function resetChainGammaSimulatorState() {
  keys = []
  creditedUnits = 0n
  lastScanBlock = DEFAULT_SCAN_BLOCK
  refreshScript = []
}

export function setChainGammaSimulatorState(next: {
  keys?: ChainGammaStatus["keys"]
  creditedUnits?: bigint
  lastScanBlock?: number | null
}) {
  if (next.keys !== undefined) keys = next.keys
  if (next.creditedUnits !== undefined) creditedUnits = next.creditedUnits
  if (next.lastScanBlock !== undefined) lastScanBlock = next.lastScanBlock
}

export function setChainGammaRefreshScript(
  steps: readonly ChainGammaRefreshStep[]
) {
  refreshScript = [...steps]
}

const status = (): ChainGammaStatus => ({
  netuid: 118,
  genesisHash:
    "0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03",
  rpcUrl: "wss://entrypoint-finney.opentensor.ai:443",
  serviceHotkey: "5DittoSimulatorServiceHotkeyFixture000000000000",
  chainAvailable: true,
  servicePublished: true,
  gammaEnabled: true,
  tokensPerDollar: 1,
  creditedGamma: gammaString(creditedUnits),
  creditedUnits: creditedUnits.toString(),
  lastScanBlock,
  keys,
})

const off = () => failure(404, "not found")

const parseUnits = (value: string | null): bigint | null =>
  value && /^\d+$/.test(value) && BigInt(value) > 0n ? BigInt(value) : null

const gammaString = (units: bigint) => {
  const whole = units / UNITS
  const rest = (units % UNITS).toString().padStart(9, "0").replace(/0+$/, "")
  return rest ? `${whole}.${rest}` : whole.toString()
}

function applyCreditStep(step: {
  creditUnits: bigint
  keyAddress?: string
  block?: number
}) {
  const matchesKey = (key: ChainGammaStatus["keys"][number]) =>
    step.keyAddress ? key.address === step.keyAddress : keys.length === 1
  if (!keys.some(matchesKey)) return
  creditedUnits += step.creditUnits
  lastScanBlock = step.block ?? (lastScanBlock ?? DEFAULT_SCAN_BLOCK) + 10
  keys = keys.map((key) => {
    if (!matchesKey(key)) return key
    const nextKeyCredited = BigInt(key.creditedUnits) + step.creditUnits
    const remainingBalance = key.deposit
      ? BigInt(key.deposit.balanceUnits) - step.creditUnits
      : 0n
    const nextDeposit =
      key.deposit && remainingBalance > 0n
        ? {
            ...key.deposit,
            balanceUnits: remainingBalance.toString(),
            balanceGamma: gammaString(remainingBalance),
            spendableUnits: remainingBalance.toString(),
            spendableGamma: gammaString(remainingBalance),
          }
        : null
    return {
      ...key,
      creditedUnits: nextKeyCredited.toString(),
      creditedGamma: gammaString(nextKeyCredited),
      uncreditedUnits: "0",
      uncreditedGamma: "0",
      deposit: nextDeposit,
    }
  })
}

export const chainGammaRoutes: SimulatorRoute[] = [
  route("GET", `${BASE}/status`, () =>
    simulatorFlagOn(CHAIN_GAMMA_FLAG) ? reply(status()) : off()
  ),
  route("POST", `${BASE}/refresh`, () => {
    if (!simulatorFlagOn(CHAIN_GAMMA_FLAG)) return off()
    const step = refreshScript.shift()
    if (step === "rate_limited") {
      return reply(
        {
          status: 429,
          code: "chain_gamma_rate_limited",
          action: "wait",
          retryAfterMs: 5_000,
          message: "Checking too often. Wait a few seconds and try again.",
          error: "Checking too often. Wait a few seconds and try again.",
        },
        429
      )
    }
    if (step && typeof step === "object") {
      applyCreditStep(step)
    }
    return reply(status())
  }),
  route("GET", `${BASE}/quote`, ({ query }) => {
    if (!simulatorFlagOn(CHAIN_GAMMA_FLAG)) return off()
    const rao = parseUnits(query.get("amountRao"))
    const alpha = parseUnits(query.get("amountAlpha"))
    if ((rao === null) === (alpha === null)) {
      return failure(400, "Give exactly one of amountRao or amountAlpha.")
    }
    const amount = (rao ?? alpha)!
    // Staked $DITTO is quoted at the same fixture rate as TAO.
    const gammaUnits =
      (amount * SIMULATOR_GAMMA_PER_TAO * MINT_BPS) / (UNITS * 10_000n)
    return reply({
      ...(rao !== null
        ? { amountRao: rao.toString() }
        : { amountAlpha: amount.toString() }),
      gammaUnits: gammaUnits.toString(),
      gamma: gammaString(gammaUnits),
      minGammaUnits: ((gammaUnits * 95n) / 100n).toString(),
      alphaBurned: "0",
      taoValueRao: amount.toString(),
      block: 5_120_000,
      toleranceBps: 500,
    })
  }),
  route("DELETE", `${BASE}/keys/:keyID`, ({ params }) => {
    if (!simulatorFlagOn(CHAIN_GAMMA_FLAG)) return off()
    const before = keys.length
    keys = keys.filter((key) => key.id !== params.keyID)
    return keys.length === before
      ? failure(404, "payment key not found")
      : noContent()
  }),
]
