import * as NodeServices from "@effect/platform-node/NodeServices"
import * as Effect from "effect/Effect"
import { readTailscaleStatus } from "./tailscale"

// Status only. Serve, enrollment, pairing and credential exchange remain explicit
// user actions; opening Settings never changes the tailnet or creates a tunnel.
export function readDeviceNetworkStatus() {
  return Effect.runPromise(
    readTailscaleStatus.pipe(Effect.provide(NodeServices.layer))
  )
}
