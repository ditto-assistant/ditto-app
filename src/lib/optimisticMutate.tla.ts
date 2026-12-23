/**
 * Formal TLA-ts spec for `src/lib/optimisticMutate.ts` over `FormalSolidRuntime`
 * and `FormalNetwork`.
 *
 * Verifies the Solid 2 / Solid Query v6 optimistic-write contract:
 * 1. `apply()` + `flush()` commits the optimistic value BEFORE the solid-query
 *    v6 action/transition starts, so the DOM never hides optimistic state until
 *    the server responds.
 * 2. On mutation rejection, the captured rollback restores the prior value.
 */

import { FormalNetwork } from "../tla/env/network.ts"
import { FormalSolidRuntime } from "../tla/env/solid.ts"

const solid = new FormalSolidRuntime(6)
const net = new FormalNetwork(3)

let phase = "idle" // "idle" | "in-flight" | "committed" | "rolled-back"
let reqId = 0
let snapshotBefore = 0

export function startOptimisticMutation(): void {
  if (phase !== "idle") return
  const id = net.send("mutate", 1, "optimistic")
  if (id === 0) return
  snapshotBefore = solid.committedValue
  // optimisticMutate: apply() then flush() BEFORE entering Solid action/transition.
  solid.writeSignal(1)
  solid.flush()
  solid.beginTransition()
  reqId = id
  phase = "in-flight"
}

export function serverResolves(): void {
  if (phase !== "in-flight") return
  if (!net.settle(reqId)) return
  solid.commitTransition()
  phase = "committed"
}

export function serverRejects(): void {
  if (phase !== "in-flight") return
  if (!net.settle(reqId)) return
  solid.rollbackTransition()
  solid.writeSignal(snapshotBefore)
  solid.flush()
  phase = "rolled-back"
}

export function invOptimisticVisibleWhileInFlight(): boolean {
  if (phase === "in-flight") {
    return solid.committedValue === 1
  }
  return true
}

export function invRollbackRestoresSnapshot(): boolean {
  if (phase === "rolled-back") {
    return solid.committedValue === snapshotBefore && !solid.inTransition
  }
  return true
}

export function invIdleNotInTransition(): boolean {
  if (phase === "idle" || phase === "committed") {
    return !solid.inTransition
  }
  return true
}
