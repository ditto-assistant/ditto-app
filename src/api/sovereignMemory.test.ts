/**
 * The relay contract, checked from both ends: every route this client calls
 * is one the backend registers (`sovereignsync.Handler.Routes`, backend
 * PR #6205), request bodies carry only fields the Go structs declare (the
 * handlers decode with `DisallowUnknownFields`), and every response schema
 * accepts what Go's `encoding/json` actually produces for those structs
 * (`__fixtures__/go-wire-responses.json`, marshalled from the real types).
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import wire from "@heyditto/sovereign-memory/fixtures/go-wire-responses.json"
import {
  AppendResultSchema,
  appendSovereignRoster,
  EnrollReceiptSchema,
  enrollSovereign,
  enrollSovereignMpc,
  getSovereignHybridPolicy,
  getSovereignKeybag,
  getSovereignStatus,
  HybridPolicySchema,
  KeybagSchema,
  MpcEnrollResultSchema,
  PullResponseSchema,
  pullSovereignEnvelopes,
  PushResponseSchema,
  pushSovereignEnvelopes,
  RotateResultSchema,
  rotateSovereignEpoch,
  ShredResultSchema,
  shredSovereignNamespace,
  SovereignStatusSchema,
} from "./sovereignMemory"

const calls = vi.hoisted(
  () => [] as { url: string; method: string; body: unknown }[]
)
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: async (
    url: string,
    _schema: unknown,
    options?: { method?: string; body?: unknown }
  ) => {
    calls.push({
      url,
      method: options?.method ?? "GET",
      body: options?.body,
    })
    return {}
  },
}))

/** `Handler.Routes` in backend `pkg/services/sovereignsync/http.go`. */
const GO_ROUTES = [
  "GET /api/v6/sovereign/status",
  "POST /api/v6/sovereign/enroll",
  "GET /api/v6/sovereign/keybag",
  "POST /api/v6/sovereign/roster",
  "POST /api/v6/sovereign/sync/push",
  "GET /api/v6/sovereign/sync/pull",
  "POST /api/v6/sovereign/epochs/rotate",
  // Closed for now, and no screen calls it. It returns with another signature.
  "DELETE /api/v6/sovereign/namespaces/{ns}/shred",
  "POST /api/v6/sovereign/mpc/enroll",
  "POST /api/v6/sovereign/mpc/release",
  "GET /api/v6/sovereign/hybrid/policy",
]

/** JSON tags of the request structs (`EnrollRequest`, `RotateRequest`, ...). */
const GO_FIELDS = {
  enroll: [
    "kdfParams",
    "genesis",
    "walletCryptoType",
    "rootIdentityPub",
    "wrappedPasskeyPrf",
    "passkeyPrfSalt",
    "wrappedPassphrase",
    "passphraseSalt",
    "wrappedRecovery",
    "wrappedEd25519",
    "walletPubKey",
    "namespaceId",
    "epochKeybags",
    "rootVersion",
    "acknowledgeServerRecoveryDestroyed",
  ],
  roster: [
    "deviceId",
    "action",
    "prevHash",
    "deviceSignPub",
    "deviceKemPub",
    "signerPub",
    "signature",
    "entrySeq",
  ],
  rotate: [
    "revoke",
    "deviceId",
    "signature",
    "snapshot",
    "namespaceId",
    "keybags",
    "newEpoch",
    "purgeOldEnvelopes",
  ],
  mpc: [
    "deviceId",
    "signature",
    "namespaceId",
    "pinnedLaunchMeasure",
    "shares",
    "epoch",
    "threshold",
    "totalNodes",
  ],
  push: ["envelopes"],
}

const ns = "ab".repeat(32)
const b64 = (n: number) => btoa("x".repeat(n))
const entry = {
  deviceId: `dev_${"3".repeat(32)}`,
  action: "ADD" as const,
  prevHash: b64(32),
  deviceSignPub: b64(32),
  deviceKemPub: b64(32),
  signerPub: b64(32),
  signature: b64(64),
  entrySeq: 0,
}

beforeEach(() => {
  calls.length = 0
})

const routeOf = (call: { url: string; method: string }) => {
  const path = new URL(call.url, "https://api.test").pathname.replace(
    /\/namespaces\/[0-9a-f]{64}\/shred$/,
    "/namespaces/{ns}/shred"
  )
  return `${call.method} ${path}`
}

describe("sovereign relay routes", () => {
  it("calls only routes the backend registers, with its query names", async () => {
    await getSovereignStatus()
    await getSovereignKeybag()
    await enrollSovereign({
      genesis: entry,
      rootIdentityPub: b64(32),
      wrappedRecovery: b64(60),
      namespaceId: b64(32),
      epochKeybags: [],
      rootVersion: 1,
      acknowledgeServerRecoveryDestroyed: true,
    })
    await appendSovereignRoster(entry)
    await pushSovereignEnvelopes([b64(300)])
    await pullSovereignEnvelopes(ns, 7, 50)
    await rotateSovereignEpoch({
      namespaceId: b64(32),
      keybags: [],
      newEpoch: 2,
      purgeOldEnvelopes: false,
    })
    await shredSovereignNamespace(ns)
    await enrollSovereignMpc({
      namespaceId: b64(32),
      pinnedLaunchMeasure: b64(48),
      shares: [],
      epoch: 1,
      threshold: 2,
      totalNodes: 3,
    })
    await getSovereignHybridPolicy("openai/gpt")
    for (const call of calls) expect(GO_ROUTES).toContain(routeOf(call))
    const pull = new URL(calls[5]!.url, "https://api.test").searchParams
    expect(Object.fromEntries(pull)).toEqual({
      ns,
      after_cursor: "7",
      limit: "50",
    })
    const hybrid = new URL(calls[9]!.url, "https://api.test").searchParams
    expect(hybrid.get("model")).toBe("openai/gpt")
  })

  it("sends only fields the Go request structs declare", async () => {
    await enrollSovereign({
      kdfParams: { v: 1 },
      genesis: entry,
      rootIdentityPub: b64(32),
      wrappedPasskeyPrf: b64(60),
      passkeyPrfSalt: b64(32),
      wrappedPassphrase: undefined,
      wrappedRecovery: b64(60),
      namespaceId: b64(32),
      epochKeybags: [],
      rootVersion: 1,
      acknowledgeServerRecoveryDestroyed: true,
    })
    await appendSovereignRoster(entry)
    await rotateSovereignEpoch({
      revoke: { ...entry, action: "REVOKE" },
      deviceId: entry.deviceId,
      signature: b64(64),
      namespaceId: b64(32),
      keybags: [],
      newEpoch: 2,
      purgeOldEnvelopes: false,
    })
    await enrollSovereignMpc({
      namespaceId: b64(32),
      pinnedLaunchMeasure: b64(48),
      shares: [{ brokerId: "a", hpkeEnc: b64(32), hpkeCt: b64(48) }],
      epoch: 1,
      threshold: 2,
      totalNodes: 3,
    })
    await pushSovereignEnvelopes([b64(300)])
    const keys = (index: number) =>
      Object.keys(JSON.parse(JSON.stringify(calls[index]!.body)))
    for (const key of keys(0)) expect(GO_FIELDS.enroll).toContain(key)
    expect(keys(1).sort()).toEqual([...GO_FIELDS.roster].sort())
    for (const key of keys(2)) expect(GO_FIELDS.rotate).toContain(key)
    for (const key of keys(3)) expect(GO_FIELDS.mpc).toContain(key)
    expect(keys(4)).toEqual(GO_FIELDS.push)
    // `undefined` optional fields are dropped, never sent as null.
    expect(JSON.stringify(calls[0]!.body)).not.toContain("wrappedPassphrase")
  })

  it("refuses a namespace id that is not 64 lowercase hex before calling", () => {
    expect(() => pullSovereignEnvelopes("A".repeat(64), 0)).toThrow()
    expect(() => shredSovereignNamespace("../keybag")).toThrow()
    expect(calls).toEqual([])
  })
})

describe("sovereign relay response schemas accept Go's encoding", () => {
  it.each([
    ["status (Standard Protection)", SovereignStatusSchema, wire.statusFresh],
    ["status (enrolled)", SovereignStatusSchema, wire.statusEnrolled],
    ["enroll receipt", EnrollReceiptSchema, wire.receipt],
    ["keybag", KeybagSchema, wire.keybag],
    ["roster append", AppendResultSchema, wire.append],
    ["push", PushResponseSchema, wire.push],
    ["pull (empty)", PullResponseSchema, wire.pullEmpty],
    ["pull", PullResponseSchema, wire.pull],
    ["rotate", RotateResultSchema, wire.rotate],
    ["shred (nil slice)", ShredResultSchema, wire.shred],
    ["mpc enroll", MpcEnrollResultSchema, wire.mpcEnroll],
    ["hybrid policy", HybridPolicySchema, wire.hybrid],
  ])("%s", (_name, schema, value) => {
    expect(schema.safeParse(value).error).toBeUndefined()
  })

  it("does not read a Standard Protection status as enrolled", () => {
    const status = SovereignStatusSchema.parse(wire.statusFresh)
    expect(status).toMatchObject({
      enrolled: false,
      legacyServerWrapPresent: true,
      mpcAvailable: false,
    })
    expect(status.rosterHead).toBeUndefined()
  })
})
