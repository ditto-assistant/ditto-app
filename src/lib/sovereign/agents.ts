/**
 * Agent connectors in sovereign spaces (DITTO-4967), byte for byte as the
 * backend reads them (`pkg/services/sovereignsync/agents.go`).
 *
 * A connector runs next to somebody's agent and works in one space. It is not
 * a trusted device: those hold the keys of every space and can change the
 * device list. A trusted device signs an approval for one space and one epoch
 * instead. Nothing here trusts the relay about who is an agent.
 */
import type {
  AddNamespaceRequest,
  AgentGrantWire,
  EpochKeybagWire,
} from "@/api/sovereignMemory"
import {
  alloc,
  bind,
  type Bytes,
  concat,
  equalBytes,
  fromB64,
  fromB64uStrict,
  fromHex,
  toB64,
  toB64u,
  toHex,
  u32be,
  utf8,
} from "./bytes"
import { epochKeybagInfo, hpkeSeal, sha256, sign, verify } from "./crypto"
import {
  deviceIdBytes,
  deviceIdFromBytes,
  isDeviceId,
  type RosterDevice,
  type VerifiedRoster,
} from "./dse1"
import type { DeviceRecord, VaultState } from "./opfsStore"

/**
 * Records under this prefix say which space a namespace belongs to. Only a
 * trusted device may write them: an agent that could would point its own
 * namespace at another space and be sent that one's memories.
 */
export const SPACE_INFO_PREFIX = "space-info:"
export const SPACE_INFO_ID = SPACE_INFO_PREFIX + "v1"

/** `AddNamespaceMessage`: what a device signs to start a further space. */
export const addNamespaceMessage = (
  uid: string,
  request: Omit<AddNamespaceRequest, "signature">
): Bytes =>
  bind(
    "ditto.sovereign.namespace-add.v1",
    utf8(uid),
    utf8(request.deviceId),
    fromB64(request.namespaceId),
    ...request.keybags.flatMap((keybag: EpochKeybagWire) => [
      utf8(keybag.targetDeviceId),
      fromB64(keybag.hpkeEnc),
      fromB64(keybag.hpkeCt),
      fromB64(keybag.recoveryWrappedEk ?? ""),
    ])
  )

/** `AgentKeyHash`: commits to a sealed epoch key. */
export const agentKeyHash = (enc: Bytes, ciphertext: Bytes): Promise<Bytes> =>
  sha256(bind("ditto.sovereign.agent-key.v1", enc, ciphertext))

/** `AgentGrantMessage`: what a trusted device signs to approve an agent. */
export const agentGrantMessage = (
  uid: string,
  grant: Omit<AgentGrantWire, "signature"> & { keyHash: string }
): Bytes =>
  bind(
    "ditto.sovereign.agent-grant.v1",
    utf8(uid),
    utf8(grant.grantorDeviceId),
    fromB64(grant.namespaceId),
    u32be(grant.epoch),
    utf8(grant.agentId),
    fromB64(grant.signPub),
    fromB64(grant.kemPub),
    fromB64(grant.keyHash)
  )

export interface AgentKeys {
  agentId: string
  /** Standard base64, as on the wire. */
  signPub: string
  kemPub: string
}

/** Approve an agent for one epoch of one space, and seal that epoch's key to it. */
export async function buildAgentGrant(input: {
  uid: string
  device: Pick<DeviceRecord, "deviceId" | "signing">
  namespaceId: string
  epoch: number
  epochKey: Bytes
  agent: AgentKeys
}): Promise<AgentGrantWire> {
  const ns = fromHex(input.namespaceId)
  const sealed = await hpkeSeal(
    fromB64(input.agent.kemPub),
    epochKeybagInfo(input.uid, ns, input.epoch, input.agent.agentId),
    alloc(0),
    input.epochKey
  )
  const unsigned = {
    agentId: input.agent.agentId,
    grantorDeviceId: input.device.deviceId,
    namespaceId: toB64(ns),
    signPub: input.agent.signPub,
    kemPub: input.agent.kemPub,
    hpkeEnc: toB64(sealed.enc),
    hpkeCt: toB64(sealed.ciphertext),
    keyHash: toB64(await agentKeyHash(sealed.enc, sealed.ciphertext)),
    epoch: input.epoch,
  }
  return {
    ...unsigned,
    signature: toB64(
      await sign(
        input.device.signing.privateKey,
        agentGrantMessage(input.uid, unsigned)
      )
    ),
  }
}

export interface SpaceAgent extends AgentKeys {
  /** Approved for the space's current epoch by a device that is trusted now. */
  active: boolean
  grantorDeviceId: string
}

/**
 * The agents a trusted device approved in one namespace. An approval that no
 * device of the verified roster signed is ignored, whatever the relay says.
 */
export async function verifiedAgents(
  uid: string,
  roster: VerifiedRoster,
  grants: readonly AgentGrantWire[],
  namespaceId: string,
  currentEpoch: number
): Promise<SpaceAgent[]> {
  const agents = new Map<string, SpaceAgent & { epoch: number }>()
  for (const grant of grants) {
    if (toHex(fromB64(grant.namespaceId)) !== namespaceId) continue
    const grantor = roster.devices.get(grant.grantorDeviceId)
    if (
      !grantor ||
      !grant.keyHash ||
      !isDeviceId(grant.agentId) ||
      roster.devices.has(grant.agentId) ||
      grant.epoch > currentEpoch ||
      !(await verify(
        fromB64(grantor.signPub),
        fromB64(grant.signature),
        agentGrantMessage(uid, { ...grant, keyHash: grant.keyHash })
      ))
    )
      continue
    const known = agents.get(grant.agentId)
    // The keys of an agent never change. Two different ones mean a forgery.
    if (
      known &&
      (known.signPub !== grant.signPub || known.kemPub !== grant.kemPub)
    )
      continue
    if (known && known.epoch >= grant.epoch) continue
    agents.set(grant.agentId, {
      agentId: grant.agentId,
      signPub: grant.signPub,
      kemPub: grant.kemPub,
      grantorDeviceId: grant.grantorDeviceId,
      epoch: grant.epoch,
      active: grant.epoch === currentEpoch && grantor.status === "active",
    })
  }
  return [...agents.values()].map(({ epoch: _epoch, ...agent }) => agent)
}

/**
 * The roster as it applies to one namespace: the trusted devices, and that
 * space's agents. An agent without access reads as a revoked device.
 */
export function withAgents(
  roster: VerifiedRoster,
  agents: readonly SpaceAgent[]
): VerifiedRoster {
  if (agents.length === 0) return roster
  const devices = new Map<string, RosterDevice>(roster.devices)
  for (const agent of agents)
    devices.set(agent.agentId, {
      deviceId: agent.agentId,
      signPub: agent.signPub,
      kemPub: agent.kemPub,
      status: agent.active ? "active" : "revoked",
      addedSeq: 0,
      revokedSeq: null,
      addedByRoot: false,
    })
  return { ...roster, devices }
}

/** Freeze what this device accepted from agents that lost their access. */
export function recordAgentWatermarks(
  state: VaultState,
  namespaceId: string,
  agents: readonly SpaceAgent[]
) {
  const removed = new Set(
    agents.filter((agent) => !agent.active).map((agent) => agent.agentId)
  )
  for (const [key, receiver] of Object.entries(state.receivers))
    if (
      removed.has(receiver.deviceId) &&
      key.startsWith(namespaceId + ":") &&
      !(key in state.revokedCutoffs)
    )
      state.revokedCutoffs[key] = receiver.nextSeq
}

// ---------------------------------------------------------------------------
// Connect code (agent → device) and check code (device → agent)
// ---------------------------------------------------------------------------

const CONNECT_PREFIX = "dac1_"

const checksum = async (body: Bytes) =>
  (await sha256(bind("ditto.sovereign.agent-connect.v1", body))).slice(0, 4)

/** What a connector prints for its owner to paste. It holds public keys only. */
export async function encodeConnectCode(agent: AgentKeys): Promise<string> {
  const body = concat(
    deviceIdBytes(agent.agentId),
    fromB64(agent.signPub),
    fromB64(agent.kemPub)
  )
  return CONNECT_PREFIX + toB64u(concat(body, await checksum(body)))
}

/** `null` when the text is not a whole connect code. */
export async function decodeConnectCode(
  code: string
): Promise<AgentKeys | null> {
  // Terminals wrap long lines, and the break comes along with a copy.
  const text = code.replace(/\s+/g, "")
  if (!text.startsWith(CONNECT_PREFIX)) return null
  let raw: Bytes
  try {
    raw = fromB64uStrict(text.slice(CONNECT_PREFIX.length))
  } catch {
    return null
  }
  if (raw.length !== 84) return null
  const body = raw.slice(0, 80)
  if (!equalBytes(raw.slice(80), await checksum(body))) return null
  return {
    agentId: deviceIdFromBytes(body.slice(0, 16)),
    signPub: toB64(body.slice(16, 48)),
    kemPub: toB64(body.slice(48, 80)),
  }
}

/** Crockford's alphabet: no I, L, O or U. */
const CHECK_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

/**
 * 80 bits that the owner types into the connector. They tie it to this
 * account's root identity and to one space, so a relay can't hand it another.
 */
export async function agentCheckCode(input: {
  uid: string
  rootIdentityPub: string
  namespaceId: string
  agent: AgentKeys
}): Promise<string> {
  const digest = await sha256(
    bind(
      "ditto.sovereign.agent-check.v1",
      utf8(input.uid),
      fromB64(input.rootIdentityPub),
      fromHex(input.namespaceId),
      utf8(input.agent.agentId),
      fromB64(input.agent.signPub),
      fromB64(input.agent.kemPub)
    )
  )
  let bits = 0n
  for (const byte of digest.slice(0, 10)) bits = (bits << 8n) | BigInt(byte)
  let out = ""
  for (let shift = 75n; shift >= 0n; shift -= 5n)
    out += CHECK_ALPHABET[Number((bits >> shift) & 31n)]
  return out.match(/.{4}/g)!.join("-")
}
