import { beforeEach, describe, expect, it, vi } from "vitest"
import { toUserFacingError } from "@/lib/errors"
import { DittoBackendError, DittoHTTPError } from "@/types/errors"
import {
  buildMacComputeHardwareInfo,
  enrollMacComputeNode,
  getMacComputeStatus,
  MAC_COMPUTE_API_BASE,
  MAC_COMPUTE_CONSENT_VERSION,
  MAC_COMPUTE_REQUIRED_RISK_IDS,
  type MacComputeNodeView,
  MacComputeStatusResponseSchema,
  requestMacComputeChallenge,
  revokeMacComputeNode,
  selectActiveMacComputeNode,
  sendMacComputeHeartbeat,
} from "./macCompute"

const mocks = vi.hoisted(() => ({
  fetchDittoAPI: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mocks.fetchDittoAPI(...args),
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mocks.fetchDittoAPIOrThrow(...args),
}))

function makeNode(patch: Partial<MacComputeNodeView> = {}): MacComputeNodeView {
  return {
    id: "11111111-2222-3333-4444-555555555555",
    nodeFingerprint: "fp-node-1",
    keyBacking: "secure-enclave",
    chipModel: "Apple M4 Pro",
    hardwareModel: "Mac16,10",
    unifiedMemoryBytes: 24 * 1024 ** 3,
    totalPhysicalCores: 12,
    maxVmSlots: 2,
    activeVmSlots: 0,
    availableVmSlots: 2,
    securityTier: "tier2",
    tier2Eligible: true,
    tier2StrictMdmEligible: false,
    sipEnabled: true,
    ssvSealed: true,
    bootSecurity: "full",
    hardenedRuntime: true,
    runnerBinarySha256: "a".repeat(64),
    blockingReasons: [],
    consentVersion: MAC_COMPUTE_CONSENT_VERSION,
    acknowledgedRiskIds: [...MAC_COMPUTE_REQUIRED_RISK_IDS],
    consentAcknowledgedAt: "2026-12-21T10:00:00.000Z",
    managedSn118Hotkey: "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY",
    managedRegistrationStatus: "registered",
    status: "active",
    lastAttestationAt: "2026-12-21T10:00:00.000Z",
    lastHeartbeatAt: "2026-12-21T10:01:00.000Z",
    createdAt: "2026-12-21T10:00:00.000Z",
    updatedAt: "2026-12-21T10:01:00.000Z",
    ...patch,
  }
}

describe("macCompute API client", () => {
  beforeEach(() => {
    mocks.fetchDittoAPI.mockReset()
    mocks.fetchDittoAPIOrThrow.mockReset()
  })

  it("posts to /challenge with expectedUserID pinning", async () => {
    const challengePayload = {
      challenge: "deadbeef".repeat(8),
      expiresAt: "2026-12-21T10:05:00.000Z",
      ttlSeconds: 300,
    }
    mocks.fetchDittoAPIOrThrow.mockResolvedValueOnce(challengePayload)

    const result = await requestMacComputeChallenge({ expectedUserID: "uid-1" })

    expect(result).toEqual(challengePayload)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      `${MAC_COMPUTE_API_BASE}/challenge`,
      expect.anything(),
      expect.objectContaining({
        method: "POST",
        body: {},
        expectedUserID: "uid-1",
      })
    )
  })

  it("posts nested consent, attestation, and hardware to /enroll", async () => {
    const enrollResponse = {
      mode: "managed_sn118_gamma_credits",
      settlementAsset: "ditto_credits",
      cashPayoutSupported: false,
      sn118Netuid: 118,
      managedRegistrationStatus: "registered",
      pendingCreditsUsd: "0.00",
      lifetimeCreditsUsd: "0.00",
      lastSyncedAt: "2026-12-21T10:01:00.000Z",
      platformEndpoint: "/api/v5/mac-compute/status",
      nodes: [makeNode()],
      node: makeNode(),
      verification: {
        highestEligibleTier: "tier2",
        nodeFingerprint: "fp-node-1",
        nodeId: "11111111-2222-3333-4444-555555555555",
        publicKeyPEM:
          "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----",
        blockingReasons: [],
        valid: true,
        signatureValid: true,
        tier2Eligible: true,
        tier2StrictMdmEligible: false,
      },
    }
    mocks.fetchDittoAPIOrThrow.mockResolvedValueOnce(enrollResponse)

    const attestation = {
      payload: {
        schemaVersion: "mac-runner.attestation.v1",
        challenge: "abcd",
        keyBacking: "secure-enclave",
      },
      publicKeyPEM: "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----",
      publicKeyBase64: "AAAA",
      signatureAlgorithm: "ECDSA-P256-SHA256",
      signatureBase64: "BBBB",
    }

    const res = await enrollMacComputeNode(
      {
        challenge: "abcd",
        consent: {
          consentVersion: MAC_COMPUTE_CONSENT_VERSION,
          acknowledgedAt: "2026-12-21T10:00:00.000Z",
          acknowledgedRiskIds: [...MAC_COMPUTE_REQUIRED_RISK_IDS],
        },
        attestation,
        hardware: {
          chipModel: "Apple M4 Pro",
          maxVmSlots: 2,
          activeVmSlots: 0,
          availableVmSlots: 2,
        },
      },
      { expectedUserID: "uid-1" }
    )

    expect(res.node.id).toBe("11111111-2222-3333-4444-555555555555")
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      `${MAC_COMPUTE_API_BASE}/enroll`,
      expect.anything(),
      expect.objectContaining({
        method: "POST",
        expectedUserID: "uid-1",
        body: {
          challenge: "abcd",
          consent: {
            consentVersion: "mac-compute-v1",
            acknowledgedAt: "2026-12-21T10:00:00.000Z",
            acknowledgedRiskIds: [...MAC_COMPUTE_REQUIRED_RISK_IDS],
          },
          attestation,
          hardware: {
            chipModel: "Apple M4 Pro",
            maxVmSlots: 2,
            activeVmSlots: 0,
            availableVmSlots: 2,
          },
        },
      })
    )
  })

  it("returns null on 404 from /status and rethrows non-404 errors", async () => {
    mocks.fetchDittoAPI.mockResolvedValueOnce({
      err: new DittoHTTPError(404, "not found"),
    })
    expect(await getMacComputeStatus({ expectedUserID: "uid-1" })).toBeNull()

    const err503 = new DittoBackendError({
      status: 503,
      code: "mac_compute_unavailable",
      message: "internal detail",
    })
    mocks.fetchDittoAPI.mockResolvedValueOnce({ err: err503 })
    await expect(
      getMacComputeStatus({ expectedUserID: "uid-1" })
    ).rejects.toThrow(err503)
  })

  it("posts heartbeat and revoke payloads cleanly", async () => {
    const node = makeNode({ status: "paused" })
    mocks.fetchDittoAPIOrThrow.mockResolvedValueOnce({
      node,
      mode: "managed_sn118_gamma_credits",
      settlementAsset: "ditto_credits",
      cashPayoutSupported: false,
      sn118Netuid: 118,
    })

    const hb = await sendMacComputeHeartbeat(
      {
        nodeId: node.id,
        status: "paused",
        paused: true,
        maxVmSlots: 2,
        activeVmSlots: 0,
        availableVmSlots: 2,
      },
      { expectedUserID: "uid-1" }
    )
    expect(hb.node.status).toBe("paused")
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      `${MAC_COMPUTE_API_BASE}/heartbeat`,
      expect.anything(),
      expect.objectContaining({
        method: "POST",
        expectedUserID: "uid-1",
      })
    )

    const revokedNode = makeNode({
      status: "revoked",
      managedRegistrationStatus: "revoked",
    })
    mocks.fetchDittoAPIOrThrow.mockResolvedValueOnce({
      node: revokedNode,
      status: {
        mode: "managed_sn118_gamma_credits",
        settlementAsset: "ditto_credits",
        cashPayoutSupported: false,
        sn118Netuid: 118,
        managedRegistrationStatus: "revoked",
        pendingCreditsUsd: "1.25",
        lifetimeCreditsUsd: "14.50",
        lastSyncedAt: "2026-12-21T10:05:00.000Z",
        platformEndpoint: "/api/v5/mac-compute/status",
        nodes: [revokedNode],
      },
    })

    const rev = await revokeMacComputeNode(
      { nodeId: node.id },
      { expectedUserID: "uid-1" }
    )
    expect(rev.node.status).toBe("revoked")
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      `${MAC_COMPUTE_API_BASE}/revoke`,
      expect.anything(),
      expect.objectContaining({
        method: "POST",
        body: { nodeId: node.id },
        expectedUserID: "uid-1",
      })
    )
  })

  it("enforces Ditto Credits-only settlement invariant in schema", () => {
    const parsed = MacComputeStatusResponseSchema.safeParse({
      mode: "managed_sn118_gamma_credits",
      settlementAsset: "ditto_credits",
      cashPayoutSupported: true,
      sn118Netuid: 118,
      managedRegistrationStatus: "registered",
      pendingCreditsUsd: "0.00",
      lifetimeCreditsUsd: "0.00",
      nodes: [],
    })
    expect(parsed.success).toBe(false)
  })

  it("clamps Apple Silicon VM slots and accounts for active/available slots", () => {
    const info = buildMacComputeHardwareInfo(
      {
        chipModel: "Apple M4 Max",
        hardwareModel: "Mac16,5",
        unifiedMemoryBytes: 64 * 1024 ** 3,
        totalPhysicalCores: 16,
        activeVmSlots: 1,
        maxVmSlots: 4,
        availableVmSlots: 3,
      },
      {
        idleOnly: true,
        pauseOnBattery: true,
        maxVmSlots: 2,
        quietHours: null,
      }
    )
    expect(info).toEqual({
      chipModel: "Apple M4 Max",
      hardwareModel: "Mac16,5",
      unifiedMemoryBytes: 64 * 1024 ** 3,
      totalPhysicalCores: 16,
      maxVmSlots: 2,
      activeVmSlots: 1,
      availableVmSlots: 1,
    })
  })

  it("selects matching non-revoked node by nodeId, then fingerprint, then latest", () => {
    const revoked = makeNode({ id: "rev-1", status: "revoked" })
    const nodeA = makeNode({ id: "node-a", nodeFingerprint: "FP-A" })
    const nodeB = makeNode({ id: "node-b", nodeFingerprint: "FP-B" })

    expect(
      selectActiveMacComputeNode([revoked, nodeA, nodeB], { nodeId: "node-b" })
        ?.id
    ).toBe("node-b")
    expect(
      selectActiveMacComputeNode([revoked, nodeA, nodeB], {
        nodeFingerprint: "fp-b",
      })?.id
    ).toBe("node-b")
    expect(selectActiveMacComputeNode([revoked, nodeA, nodeB])?.id).toBe(
      "node-a"
    )
    expect(selectActiveMacComputeNode([revoked])).toBeNull()
  })

  it("maps mac_compute_* backend error codes to fixed user-facing copy without raw message leakage", () => {
    const t = (text: string) => text
    const err = new DittoBackendError({
      status: 403,
      code: "mac_compute_attestation_failed",
      message: "SECRET_INTERNAL_STACK_DETAIL_DO_NOT_LEAK",
    })
    const uiDefault = toUserFacingError(err, t)
    expect(uiDefault.title).toBe("Hardware attestation verification failed")
    expect(uiDefault.message).toContain("Secure Enclave signature")
    expect(uiDefault.message).not.toContain(
      "SECRET_INTERNAL_STACK_DETAIL_DO_NOT_LEAK"
    )
    expect(uiDefault.retryable).toBe(true)

    const uiWithOp = toUserFacingError(err, t, {
      operation: "Couldn't sync Ditto Mac Compute",
    })
    expect(uiWithOp.title).toBe("Couldn't sync Ditto Mac Compute")
    expect(uiWithOp.message).toContain("Secure Enclave signature")
    expect(uiWithOp.message).not.toContain(
      "SECRET_INTERNAL_STACK_DETAIL_DO_NOT_LEAK"
    )
  })
})
