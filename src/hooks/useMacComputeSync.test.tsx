/// <reference lib="dom" />
import { createRoot, createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  MacComputeEnrollResponse,
  MacComputeNodeView,
  MacComputeStatusResponse,
} from "@/api/macCompute"
import type {
  DesktopMacRunnerAttestationReport,
  DesktopMacRunnerStatus,
  DittoDesktopMacRunnerAPI,
} from "@/types/desktop"
import { DittoBackendError } from "@/types/errors"
import {
  formatShortMacComputeNodeId,
  useMacComputeSync,
  type UseMacComputeSyncResult,
} from "./useMacComputeSync"

const apiMocks = vi.hoisted(() => ({
  requestMacComputeChallenge: vi.fn(),
  enrollMacComputeNode: vi.fn(),
  getMacComputeStatus: vi.fn(),
  sendMacComputeHeartbeat: vi.fn(),
  revokeMacComputeNode: vi.fn(),
}))

vi.mock("@/api/macCompute", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/macCompute")>()
  return {
    ...actual,
    requestMacComputeChallenge: (...args: unknown[]) =>
      apiMocks.requestMacComputeChallenge(...args),
    enrollMacComputeNode: (...args: unknown[]) =>
      apiMocks.enrollMacComputeNode(...args),
    getMacComputeStatus: (...args: unknown[]) =>
      apiMocks.getMacComputeStatus(...args),
    sendMacComputeHeartbeat: (...args: unknown[]) =>
      apiMocks.sendMacComputeHeartbeat(...args),
    revokeMacComputeNode: (...args: unknown[]) =>
      apiMocks.revokeMacComputeNode(...args),
  }
})

const ATTESTATION_REPORT: DesktopMacRunnerAttestationReport = {
  payload: {
    schemaVersion: "mac-runner.attestation.v1",
    challenge: "challenge-hex-123",
    keyBacking: "secure-enclave",
    tier2Eligible: true,
  },
  publicKeyPEM: "-----BEGIN PUBLIC KEY-----\nTEST\n-----END PUBLIC KEY-----",
  publicKeyBase64: "VEVTVA==",
  signatureAlgorithm: "ECDSA-P256-SHA256",
  signatureBase64: "U0lHTkFUVVJF",
}

function makeSidecarStatus(
  patch: Partial<DesktopMacRunnerStatus> = {}
): DesktopMacRunnerStatus {
  return {
    supported: true,
    unsupportedReason: null,
    platform: "darwin-arm64",
    state: "running",
    installed: true,
    installedVersion: "v0.4.0",
    running: true,
    enabled: true,
    paused: false,
    manifestConfigured: true,
    usingDevOverride: false,
    consent: {
      consentVersion: "mac-compute-v1",
      acknowledgedAt: "2026-12-21T10:00:00.000Z",
      acknowledgedRiskIds: [
        "separate_sidecar_bsl",
        "isolated_vm_workloads",
        "managed_sn118_gamma_credits",
        "hardware_power_beta_risks",
      ],
    },
    consentValid: true,
    preferences: {
      idleOnly: true,
      pauseOnBattery: true,
      maxVmSlots: 2,
      quietHours: null,
    },
    hardware: {
      chipModel: "Apple M4 Pro",
      hardwareModel: "Mac16,10",
      unifiedMemoryBytes: 24 * 1024 ** 3,
      totalPhysicalCores: 12,
      activeVmSlots: 0,
      maxVmSlots: 2,
      availableVmSlots: 2,
    },
    securityPosture: {
      tier2Eligible: true,
      highestEligibleTier: "tier2",
      blockingReasons: [],
      sipEnabled: true,
      ssvSealed: true,
      hardenedRuntime: true,
      secureEnclaveKeyBacked: true,
      collectedAt: "2026-12-21T10:00:00.000Z",
    },
    credits: {
      mode: "managed_sn118_gamma_credits",
      settlementAsset: "ditto_credits",
      cashPayoutSupported: false,
      sn118Netuid: 118,
      managedRegistrationStatus: "pending_sync",
      pendingCreditsUsd: "0.00",
      lifetimeCreditsUsd: "0.00",
      lastSyncedAt: null,
      platformEndpoint: "/api/v5/mac-compute/status",
    },
    lastError: null,
    ...patch,
  }
}

function makeNode(patch: Partial<MacComputeNodeView> = {}): MacComputeNodeView {
  return {
    id: "12345678-aaaa-bbbb-cccc-ddddeeee9999",
    nodeFingerprint: "fp-mac-1",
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
    consentVersion: "mac-compute-v1",
    acknowledgedRiskIds: [
      "separate_sidecar_bsl",
      "isolated_vm_workloads",
      "managed_sn118_gamma_credits",
      "hardware_power_beta_risks",
    ],
    consentAcknowledgedAt: "2026-12-21T10:00:00.000Z",
    managedSn118Hotkey: "5Hotkey",
    managedRegistrationStatus: "registered",
    status: "active",
    lastAttestationAt: "2026-12-21T10:00:00.000Z",
    lastHeartbeatAt: "2026-12-21T10:01:00.000Z",
    createdAt: "2026-12-21T10:00:00.000Z",
    updatedAt: "2026-12-21T10:01:00.000Z",
    ...patch,
  }
}

function makeStatusResponse(
  patch: Partial<MacComputeStatusResponse> = {}
): MacComputeStatusResponse {
  return {
    mode: "managed_sn118_gamma_credits",
    settlementAsset: "ditto_credits",
    cashPayoutSupported: false,
    sn118Netuid: 118,
    managedRegistrationStatus: "registered",
    pendingCreditsUsd: "2.75",
    lifetimeCreditsUsd: "18.50",
    lastSyncedAt: "2026-12-21T10:01:00.000Z",
    platformEndpoint: "/api/v5/mac-compute/status",
    nodes: [makeNode()],
    ...patch,
  }
}

function makeEnrollResponse(
  nodePatch: Partial<MacComputeNodeView> = {},
  statusPatch: Partial<MacComputeStatusResponse> = {}
): MacComputeEnrollResponse {
  const node = makeNode(nodePatch)
  return {
    ...makeStatusResponse({
      managedRegistrationStatus: node.managedRegistrationStatus,
      nodes: [node],
      ...statusPatch,
    }),
    node,
    verification: {
      highestEligibleTier: node.tier2Eligible ? "tier2" : "tier1",
      nodeFingerprint: node.nodeFingerprint,
      nodeId: node.id,
      publicKeyPEM: ATTESTATION_REPORT.publicKeyPEM,
      blockingReasons: [...node.blockingReasons],
      valid: true,
      signatureValid: true,
      tier2Eligible: node.tier2Eligible,
      tier2StrictMdmEligible: false,
    },
  }
}

function makeRunnerBridge() {
  const attest = vi.fn(async (_challenge: string) => ({
    ok: true as const,
    value: ATTESTATION_REPORT,
  }))
  const bridge = {
    attest,
  } as unknown as DittoDesktopMacRunnerAPI
  return { bridge, attest }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
  flush()
}

describe("useMacComputeSync", () => {
  beforeEach(() => {
    Object.values(apiMocks).forEach((fn) => fn.mockReset())
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("formats long node IDs concisely while keeping short IDs intact", () => {
    expect(formatShortMacComputeNodeId("node-short")).toBe("node-short")
    expect(
      formatShortMacComputeNodeId("12345678-aaaa-bbbb-cccc-ddddeeee9999")
    ).toBe("12345678…9999")
  })

  it("auto-enrolls via challenge -> sidecar attest -> enroll when running with no backend node", async () => {
    apiMocks.getMacComputeStatus.mockResolvedValueOnce(
      makeStatusResponse({
        managedRegistrationStatus: "not_enrolled",
        nodes: [],
      })
    )
    apiMocks.requestMacComputeChallenge.mockResolvedValueOnce({
      challenge: "challenge-hex-123",
      expiresAt: "2026-12-21T10:05:00.000Z",
      ttlSeconds: 300,
    })
    apiMocks.enrollMacComputeNode.mockResolvedValueOnce(makeEnrollResponse())

    const { bridge, attest } = makeRunnerBridge()
    let sync!: UseMacComputeSyncResult
    let dispose!: () => void

    createRoot((d) => {
      dispose = d
      const [sidecar] = createSignal<DesktopMacRunnerStatus | undefined>(
        makeSidecarStatus()
      )
      sync = useMacComputeSync({
        sidecarStatus: sidecar,
        macRunnerApi: bridge,
        expectedUserID: () => "uid-a",
        heartbeatIntervalMs: 0,
      })
    })

    flush()
    await flushMicrotasks()
    await flushMicrotasks()

    expect(apiMocks.getMacComputeStatus).toHaveBeenCalledWith({
      expectedUserID: "uid-a",
    })
    expect(apiMocks.requestMacComputeChallenge).toHaveBeenCalledWith({
      expectedUserID: "uid-a",
    })
    expect(attest).toHaveBeenCalledWith("challenge-hex-123")
    expect(apiMocks.enrollMacComputeNode).toHaveBeenCalledWith(
      expect.objectContaining({
        challenge: "challenge-hex-123",
        attestation: ATTESTATION_REPORT,
        consent: expect.objectContaining({
          consentVersion: "mac-compute-v1",
        }),
        hardware: expect.objectContaining({
          chipModel: "Apple M4 Pro",
          maxVmSlots: 2,
        }),
      }),
      { expectedUserID: "uid-a" }
    )
    expect(sync.activeNode()?.id).toBe("12345678-aaaa-bbbb-cccc-ddddeeee9999")
    expect(sync.syncState()).toBe("synced")
    expect(sync.effectiveTier2Eligible()).toBe(true)
    expect(sync.creditsSummary().pendingCreditsUsd).toBe("2.75")

    dispose()
  })

  it("sends periodic heartbeats and refreshes credits, re-enrolling if node was revoked remotely", async () => {
    vi.useFakeTimers()
    const enrolledNode = makeNode()
    const reenrolledNode = makeNode({
      id: "99999999-aaaa-bbbb-cccc-ddddeeee1111",
    })
    let backendActiveNode = enrolledNode
    apiMocks.getMacComputeStatus.mockImplementation(async () =>
      makeStatusResponse({ nodes: [backendActiveNode] })
    )
    apiMocks.sendMacComputeHeartbeat
      .mockResolvedValueOnce({
        node: makeNode({ lastHeartbeatAt: "2026-12-21T10:02:00.000Z" }),
        mode: "managed_sn118_gamma_credits",
        settlementAsset: "ditto_credits",
        cashPayoutSupported: false,
        sn118Netuid: 118,
      })
      .mockRejectedValueOnce(
        new DittoBackendError({
          status: 409,
          code: "mac_compute_node_revoked",
          message: "node was revoked",
        })
      )
    apiMocks.requestMacComputeChallenge.mockResolvedValueOnce({
      challenge: "challenge-reenroll",
      expiresAt: "2026-12-21T10:10:00.000Z",
    })
    apiMocks.enrollMacComputeNode.mockImplementationOnce(async () => {
      backendActiveNode = reenrolledNode
      return makeEnrollResponse({ id: reenrolledNode.id })
    })

    const { bridge, attest } = makeRunnerBridge()
    let sync!: UseMacComputeSyncResult
    let dispose!: () => void

    createRoot((d) => {
      dispose = d
      const [sidecar] = createSignal<DesktopMacRunnerStatus | undefined>(
        makeSidecarStatus()
      )
      sync = useMacComputeSync({
        sidecarStatus: sidecar,
        macRunnerApi: bridge,
        expectedUserID: () => "uid-a",
        heartbeatIntervalMs: 30_000,
      })
    })

    flush()
    await flushMicrotasks()
    expect(sync.activeNode()?.id).toBe(enrolledNode.id)

    // First periodic heartbeat succeeds and refreshes status.
    await vi.advanceTimersByTimeAsync(30_000)
    await flushMicrotasks()
    expect(apiMocks.sendMacComputeHeartbeat).toHaveBeenCalledTimes(1)
    expect(apiMocks.sendMacComputeHeartbeat).toHaveBeenLastCalledWith(
      expect.objectContaining({
        nodeId: enrolledNode.id,
        status: "active",
        paused: false,
        maxVmSlots: 2,
      }),
      { expectedUserID: "uid-a" }
    )

    // Second heartbeat receives mac_compute_node_revoked -> automatically re-enrolls.
    await vi.advanceTimersByTimeAsync(30_000)
    await flushMicrotasks()
    expect(apiMocks.requestMacComputeChallenge).toHaveBeenCalledTimes(1)
    expect(attest).toHaveBeenCalledWith("challenge-reenroll")
    expect(apiMocks.enrollMacComputeNode).toHaveBeenCalledTimes(1)
    expect(sync.activeNode()?.id).toBe("99999999-aaaa-bbbb-cccc-ddddeeee1111")

    dispose()
  })

  it("handles offline/sync errors cleanly and supports best-effort revoke without throwing", async () => {
    apiMocks.getMacComputeStatus.mockRejectedValueOnce(
      new TypeError("Failed to fetch")
    )
    apiMocks.revokeMacComputeNode.mockRejectedValueOnce(
      new TypeError("Failed to fetch")
    )

    const { bridge } = makeRunnerBridge()
    let sync!: UseMacComputeSyncResult
    let dispose!: () => void

    createRoot((d) => {
      dispose = d
      const [sidecar] = createSignal<DesktopMacRunnerStatus | undefined>(
        makeSidecarStatus()
      )
      sync = useMacComputeSync({
        sidecarStatus: sidecar,
        macRunnerApi: bridge,
        expectedUserID: () => "uid-a",
        heartbeatIntervalMs: 0,
      })
    })

    flush()
    await flushMicrotasks()
    expect(sync.syncState()).toBe("offline")
    expect(sync.syncError()).toBeInstanceOf(TypeError)

    // Best-effort revoke attempts backend call and returns false cleanly on offline error.
    const revoked = await sync.revokeBestEffort()
    expect(apiMocks.revokeMacComputeNode).toHaveBeenCalledTimes(1)
    expect(revoked).toBe(false)

    dispose()
  })

  it("fails closed on Tier 2 eligibility when local posture blocks even if backend was previously verified", async () => {
    apiMocks.getMacComputeStatus.mockResolvedValueOnce(
      makeStatusResponse({ nodes: [makeNode({ tier2Eligible: true })] })
    )

    const { bridge } = makeRunnerBridge()
    let sync!: UseMacComputeSyncResult
    let setSidecar!: (next: DesktopMacRunnerStatus) => void
    let dispose!: () => void

    createRoot((d) => {
      dispose = d
      const [sidecar, update] = createSignal<
        DesktopMacRunnerStatus | undefined
      >(makeSidecarStatus())
      setSidecar = update
      sync = useMacComputeSync({
        sidecarStatus: sidecar,
        macRunnerApi: bridge,
        expectedUserID: () => "uid-a",
        heartbeatIntervalMs: 0,
      })
    })

    flush()
    await flushMicrotasks()
    expect(sync.effectiveTier2Eligible()).toBe(true)

    setSidecar(
      makeSidecarStatus({
        securityPosture: {
          tier2Eligible: false,
          highestEligibleTier: "tier1",
          blockingReasons: ["sip-disabled-or-unverified"],
          sipEnabled: false,
          ssvSealed: true,
          hardenedRuntime: true,
          secureEnclaveKeyBacked: true,
          collectedAt: "2026-12-21T10:05:00.000Z",
        },
      })
    )
    flush()

    expect(sync.effectiveTier2Eligible()).toBe(false)
    expect(sync.effectiveBlockingReasons()).toContain(
      "sip-disabled-or-unverified"
    )

    dispose()
  })

  it("resets backend state and re-fetches cleanly when the signed-in account changes", async () => {
    apiMocks.getMacComputeStatus
      .mockResolvedValueOnce(
        makeStatusResponse({
          nodes: [makeNode({ id: "aaaaaaaa-1111-2222-3333-444444444444" })],
          pendingCreditsUsd: "5.00",
        })
      )
      .mockResolvedValueOnce(
        makeStatusResponse({
          nodes: [makeNode({ id: "bbbbbbbb-1111-2222-3333-444444444444" })],
          pendingCreditsUsd: "0.50",
        })
      )

    const { bridge } = makeRunnerBridge()
    let sync!: UseMacComputeSyncResult
    let setUid!: (next: string | undefined) => void
    let dispose!: () => void

    createRoot((d) => {
      dispose = d
      const [uid, updateUid] = createSignal<string | undefined>("uid-a")
      setUid = updateUid
      const [sidecar] = createSignal<DesktopMacRunnerStatus | undefined>(
        makeSidecarStatus()
      )
      sync = useMacComputeSync({
        sidecarStatus: sidecar,
        macRunnerApi: bridge,
        expectedUserID: uid,
        heartbeatIntervalMs: 0,
      })
    })

    flush()
    await flushMicrotasks()
    expect(sync.activeNode()?.id).toBe("aaaaaaaa-1111-2222-3333-444444444444")
    expect(sync.creditsSummary().pendingCreditsUsd).toBe("5.00")

    setUid("uid-b")
    flush()
    await flushMicrotasks()
    expect(sync.activeNode()?.id).toBe("bbbbbbbb-1111-2222-3333-444444444444")
    expect(sync.creditsSummary().pendingCreditsUsd).toBe("0.50")

    dispose()
  })
})
