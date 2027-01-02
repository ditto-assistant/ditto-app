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

/** What the root key signs to say that a namespace is this space's. */
const spaceInfoMessage = (uid: string, namespaceId: string, kgId: string) =>
  bind(
    "ditto.sovereign.space-info.v1",
    utf8(uid),
    fromHex(namespaceId),
    utf8(kgId)
  )

/** The record that tells the owner's other devices which space this is. */
export async function buildSpaceInfo(
  uid: string,
  identityKey: CryptoKey,
  namespaceId: string,
  kgId: string
): Promise<{ kgId: string; signature: string }> {
  const message = spaceInfoMessage(uid, namespaceId, kgId)
  return { kgId, signature: toB64(await sign(identityKey, message)) }
}

/**
 * The space a record names, if the root key signed it for this namespace.
 * A device alone can't be believed: one that was removed since could have sent
 * a space's memories into a namespace that its agent still reads.
 */
export async function verifiedSpaceInfo(
  uid: string,
  identityPub: Bytes,
  namespaceId: string,
  value: unknown
): Promise<string | null> {
  const info = value as { kgId?: unknown; signature?: unknown } | null
  if (
    typeof info?.kgId !== "string" ||
    !info.kgId.startsWith("app_") ||
    typeof info.signature !== "string"
  )
    return null
  try {
    const message = spaceInfoMessage(uid, namespaceId, info.kgId)
    return (await verify(identityPub, fromB64(info.signature), message))
      ? info.kgId
      : null
  } catch {
    return null
  }
}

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
  /** The latest epoch it was approved for. */
  epoch: number
  /** Trusted devices disagree about its keys, so it never has access. */
  conflicted?: boolean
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
  const agents = new Map<string, SpaceAgent>()
  // The sealed key isn't here to check against `keyHash`: the relay returns it
  // to the agent alone, and the agent checks it.
  const signed = async (grant: AgentGrantWire, grantor: RosterDevice) => {
    try {
      return (
        !!grant.keyHash &&
        toHex(fromB64(grant.namespaceId)) === namespaceId &&
        (await verify(
          fromB64(grantor.signPub),
          fromB64(grant.signature),
          agentGrantMessage(uid, { ...grant, keyHash: grant.keyHash })
        ))
      )
    } catch {
      return false // a malformed row must not hide the others
    }
  }
  const conflicted = new Set<string>()
  // Trusted devices first: a revoked one's word must not undo theirs.
  const isTrusted = (grant: AgentGrantWire) =>
    roster.devices.get(grant.grantorDeviceId)?.status === "active"
  const ordered = [
    ...grants.filter(isTrusted),
    ...grants.filter((grant) => !isTrusted(grant)),
  ]
  for (const grant of ordered) {
    const grantor = roster.devices.get(grant.grantorDeviceId)
    if (
      !grantor ||
      !isDeviceId(grant.agentId) ||
      roster.devices.has(grant.agentId) ||
      grant.epoch > currentEpoch ||
      !(await signed(grant, grantor))
    )
      continue
    const known = agents.get(grant.agentId)
    // One key has several spellings in base64, which are no disagreement.
    const signPub = toB64(fromB64(grant.signPub))
    const kemPub = toB64(fromB64(grant.kemPub))
    // The keys of an agent never change. Two different ones mean a forgery, and
    // the relay picks the order, so neither counts. The agent stays listed
    // without access: its records are skipped instead of stopping the pull.
    if (known && (known.signPub !== signPub || known.kemPub !== kemPub)) {
      if (grantor.status !== "active") continue
      conflicted.add(grant.agentId)
    }
    if (known && known.epoch >= grant.epoch) continue
    agents.set(grant.agentId, {
      agentId: grant.agentId,
      signPub,
      kemPub,
      grantorDeviceId: grant.grantorDeviceId,
      epoch: grant.epoch,
      active: grant.epoch === currentEpoch && grantor.status === "active",
    })
  }
  return [...agents.values()].map((agent) => ({
    ...agent,
    ...(conflicted.has(agent.agentId) && { active: false, conflicted: true }),
  }))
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

/**
 * Freeze what this device accepted from agents that lost their access. One that
 * is approved again starts over, as a device does.
 */
export function recordAgentWatermarks(
  state: VaultState,
  namespaceId: string,
  agents: readonly SpaceAgent[]
) {
  const active = new Map(agents.map((agent) => [agent.agentId, agent.active]))
  for (const [key, receiver] of Object.entries(state.receivers)) {
    if (!key.startsWith(namespaceId + ":")) continue
    const access = active.get(receiver.deviceId)
    if (access) delete state.revokedCutoffs[key]
    else if (access === false && !(key in state.revokedCutoffs))
      state.revokedCutoffs[key] = receiver.nextSeq
  }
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
