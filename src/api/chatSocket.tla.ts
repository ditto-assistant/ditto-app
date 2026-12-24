/**
 * Formal TLA-ts spec for `src/api/chatSocket.ts` session lifecycle.
 *
 * Models `connect()`, `close()`, and stale `mintTicket()` resolution/rejection
 * across session boundaries over `FormalNetwork` (covering PR #5737 fixes).
 */

import { FormalNetwork } from "../tla/env/network.ts"

const net = new FormalNetwork(4)

let started = false
let session = 0
let dialing = false
let hasCapabilities = false
let activeSocketSession = 0

let mint1Req = 0
let mint1Session = 0
let mint2Req = 0
let mint2Session = 0

export function connect(): void {
  if (started || session >= 3) return
  const nextSession = session + 1
  const reqId = net.send("mintTicket", nextSession, "ticket")
  if (reqId === 0) return
  started = true
  session = nextSession
  dialing = true
  if (mint1Req === 0) {
    mint1Req = reqId
    mint1Session = nextSession
  } else if (mint2Req === 0) {
    mint2Req = reqId
    mint2Session = nextSession
  }
}

export function close(): void {
  if (!started) return
  started = false
  session = session + 1
  dialing = false
  hasCapabilities = false
  activeSocketSession = 0
}

function handleMintResolve(reqId: number, mySession: number): void {
  if (reqId === 0 || !net.settle(reqId)) return
  // Guard from PR #5737: ignore stale mintTicket resolution after close/reconnect.
  if (!started || session !== mySession) return
  hasCapabilities = true
  activeSocketSession = mySession
  dialing = false
}

function handleMintReject(reqId: number, mySession: number): void {
  if (reqId === 0 || !net.settle(reqId)) return
  // Guard from PR #5737: stale rejection must not clear current session dialing.
  if (!started || session !== mySession) return
  dialing = false
}

export function mint1Resolve(): void {
  handleMintResolve(mint1Req, mint1Session)
}

export function mint1Reject(): void {
  handleMintReject(mint1Req, mint1Session)
}

export function mint2Resolve(): void {
  handleMintResolve(mint2Req, mint2Session)
}

export function mint2Reject(): void {
  handleMintReject(mint2Req, mint2Session)
}

export function invNoCapabilitiesWhenIdle(): boolean {
  return started || !hasCapabilities
}

export function invDialingMatchesActiveCurrentMint(): boolean {
  const currentMintPending =
    (mint1Session === session && net.hasPending(mint1Req)) ||
    (mint2Session === session && net.hasPending(mint2Req))
  if (!started) return !dialing
  return dialing === currentMintPending
}

export function invNoLeakedSocket(): boolean {
  if (!started) return activeSocketSession === 0
  return activeSocketSession === 0 || activeSocketSession === session
}
