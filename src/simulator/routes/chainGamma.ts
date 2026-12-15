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
/** Fixture rate: credit (1e9 units per $1) per TAO, before the mint's spread. */
export const SIMULATOR_GAMMA_PER_TAO = 400n * UNITS
/** The share of a mint the chain credits after its spread, in basis points. */
const MINT_BPS = 9_950n

let keys: ChainGammaStatus["keys"] = []

export function resetChainGammaSimulatorState() {
  keys = []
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
  creditedGamma: "0",
  creditedUnits: "0",
  lastScanBlock: 5_120_000,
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

export const chainGammaRoutes: SimulatorRoute[] = [
  route("GET", `${BASE}/status`, () =>
    simulatorFlagOn(CHAIN_GAMMA_FLAG) ? reply(status()) : off()
  ),
  route("POST", `${BASE}/refresh`, () =>
    simulatorFlagOn(CHAIN_GAMMA_FLAG) ? reply(status()) : off()
  ),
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
