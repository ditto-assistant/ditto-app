/**
 * Lock to subscribe (DITTO-5006, backend pkg/api/v5 alpha_lock.go) in the
 * simulator: one linked wallet with nothing locked yet. There is no chain, so
 * a scenario or a test sets what the wallet has locked.
 *
 *   GET  /api/v5/alpha-lock/status   → the offer, the wallet and any plan
 *   POST /api/v5/alpha-lock/refresh  → the same, with what checking did
 *
 * Both answer 404 while `alpha_lock_subscriptions` is off.
 */
import type { AlphaLockStatus } from "@/api/alphaLock"
import { simulatorFlagOn } from "../simulatorFlags"
import { failure, reply, route, type SimulatorRoute } from "./router"

const FLAG = "alpha_lock_subscriptions"
const BASE = "/api/v5/alpha-lock"

export const alphaLockFixture = (): AlphaLockStatus => ({
  netuid: 118,
  genesisHash:
    "0x2f0555cc76fc2840a25a6ea3b9637146806f1f44b090c175ffde2a7e5ab36c03",
  rpcUrl: "wss://entrypoint-finney.opentensor.ai:443",
  lockHotkey: "5DAAnrj7VHTznn2AWBemMuyBwZWs6FNFjdyVXUeYum3PTXFy",
  chainAvailable: true,
  alphaPriceUsd: 0.337,
  hasOtherPlan: false,
  tiers: [
    {
      planKey: "solo",
      name: "Plus",
      lockRao: "3000000000000",
      monthlyUsageUnits: 10_000_000_000,
      priceCents: 1900,
    },
    {
      planKey: "pro",
      name: "Pro",
      lockRao: "15000000000000",
      monthlyUsageUnits: 60_000_000_000,
      priceCents: 9700,
    },
  ],
  maxRao: "50000000000000",
  roomRao: "500000000000000",
  stepRao: "1000000000000",
  stepUsageUnits: 4_000_000_000,
  wallets: [
    {
      address: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
      lockedRao: "0",
      perpetual: false,
    },
  ],
  active: null,
})

let state = alphaLockFixture()

export function setAlphaLockSimulatorState(
  next: Partial<AlphaLockStatus> | null
) {
  state = { ...alphaLockFixture(), ...next }
}

const off = () => failure(404, "not found")

export const alphaLockRoutes: SimulatorRoute[] = [
  route("GET", `${BASE}/status`, () =>
    simulatorFlagOn(FLAG) ? reply(state) : off()
  ),
  route("POST", `${BASE}/refresh`, () =>
    simulatorFlagOn(FLAG)
      ? reply({ ...state, result: state.active ? "active" : "not_locked" })
      : off()
  ),
]
