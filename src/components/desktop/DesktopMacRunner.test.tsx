/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { TranslationProvider } from "solid-translate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  MacComputeEnrollResponse,
  MacComputeNodeView,
  MacComputeStatusResponse,
} from "@/api/macCompute"
import { setTestFlags } from "@/test/featureFlags"
import type {
  DesktopMacRunnerAttestationReport,
  DesktopMacRunnerConsentInput,
  DesktopMacRunnerManifest,
  DesktopMacRunnerPreferencesPatch,
  DesktopMacRunnerStatus,
  DittoDesktopMacRunnerAPI,
} from "@/types/desktop"
import { DittoBackendError } from "@/types/errors"
import DesktopMacRunner from "./DesktopMacRunner"

const apiMocks = vi.hoisted(() => ({
  requestMacComputeChallenge: vi.fn(),
  enrollMacComputeNode: vi.fn(),
  getMacComputeStatus: vi.fn(),
  sendMacComputeHeartbeat: vi.fn(),
  revokeMacComputeNode: vi.fn(),
}))

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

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

const MANIFEST: DesktopMacRunnerManifest = {
  version: "v0.4.0",
  license: "BSL-1.1",
  repo: "ditto-assistant/mac-runner",
  fallbackRepos: ["omniaura/mac-runner"],
  mirrorBaseUrl: "https://downloads.heyditto.ai/mac-runner",
  assetFilename: "mac-runner-darwin-arm64",
  sha256Pinned: true,
  sha256: "a".repeat(64),
  requiredConsentVersion: "mac-compute-v1",
  requiredRiskIds: [
    "separate_sidecar_bsl",
    "isolated_vm_workloads",
    "managed_sn118_gamma_credits",
    "hardware_power_beta_risks",
  ],
}

const ATTESTATION_REPORT: DesktopMacRunnerAttestationReport = {
  payload: {
    schemaVersion: "mac-runner.attestation.v1",
    challenge: "challenge-abc",
    keyBacking: "secure-enclave",
    tier2Eligible: true,
  },
  publicKeyPEM: "-----BEGIN PUBLIC KEY-----\nTEST\n-----END PUBLIC KEY-----",
  publicKeyBase64: "VEVTVA==",
  signatureAlgorithm: "ECDSA-P256-SHA256",
  signatureBase64: "U0lHTkFUVVJF",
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
    maxVmSlots: 1,
    activeVmSlots: 0,
    availableVmSlots: 1,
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
    acknowledgedRiskIds: [...MANIFEST.requiredRiskIds],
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

function makeBackendStatus(
  patch: Partial<MacComputeStatusResponse> = {}
): MacComputeStatusResponse {
  return {
    mode: "managed_sn118_gamma_credits",
    settlementAsset: "ditto_credits",
    cashPayoutSupported: false,
    sn118Netuid: 118,
    managedRegistrationStatus: "registered",
    pendingCreditsUsd: "3.40",
    lifetimeCreditsUsd: "29.75",
    lastSyncedAt: "2026-12-21T10:05:00.000Z",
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
    ...makeBackendStatus({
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

function makeStatus(
  patch: Partial<DesktopMacRunnerStatus> = {}
): DesktopMacRunnerStatus {
  return {
    supported: true,
    unsupportedReason: null,
    platform: "darwin-arm64",
    state: "not_installed",
    installed: false,
    installedVersion: null,
    running: false,
    enabled: false,
    paused: false,
    manifestConfigured: true,
    usingDevOverride: false,
    consent: null,
    consentValid: false,
    preferences: {
      idleOnly: true,
      pauseOnBattery: true,
      maxVmSlots: 1,
      quietHours: null,
    },
    hardware: null,
    securityPosture: null,
    credits: {
      mode: "managed_sn118_gamma_credits",
      settlementAsset: "ditto_credits",
      cashPayoutSupported: false,
      sn118Netuid: 118,
      managedRegistrationStatus: "not_enrolled",
      pendingCreditsUsd: "0.00",
      lifetimeCreditsUsd: "0.00",
      lastSyncedAt: null,
      platformEndpoint: "/api/v5/mac-compute/status",
    },
    lastError: null,
    ...patch,
  }
}

function activeRunningStatus(
  patch: Partial<DesktopMacRunnerStatus> = {}
): DesktopMacRunnerStatus {
  return makeStatus({
    state: "running",
    installed: true,
    installedVersion: "v0.4.0",
    running: true,
    enabled: true,
    paused: false,
    consentValid: true,
    consent: {
      consentVersion: "mac-compute-v1",
      acknowledgedAt: "2026-12-21T10:00:00.000Z",
      acknowledgedRiskIds: [...MANIFEST.requiredRiskIds],
    },
    hardware: {
      chipModel: "Apple M4 Pro",
      hardwareModel: "Mac16,10",
      unifiedMemoryBytes: 24 * 1024 ** 3,
      totalPhysicalCores: 12,
      activeVmSlots: 0,
      maxVmSlots: 1,
      availableVmSlots: 1,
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
      pendingCreditsUsd: "1.25",
      lifetimeCreditsUsd: "14.50",
      lastSyncedAt: null,
      platformEndpoint: "/api/v5/mac-compute/status",
    },
    ...patch,
  })
}

function mountBridge(initial: DesktopMacRunnerStatus) {
  let current = initial
  let listener: ((status: DesktopMacRunnerStatus) => void) | undefined

  const raw = {
    status: vi.fn(async () => ({ ok: true as const, value: current })),
    getManifest: vi.fn(async () => ({ ok: true as const, value: MANIFEST })),
    install: vi.fn(async (_consent: DesktopMacRunnerConsentInput) => {
      current = activeRunningStatus()
      return { ok: true as const, value: current }
    }),
    uninstall: vi.fn(async () => {
      current = makeStatus()
      return { ok: true as const, value: current }
    }),
    setEnabled: vi.fn(async (enabled: boolean) => {
      current = {
        ...current,
        enabled,
        running: enabled,
        state: enabled ? "running" : "stopped",
      }
      return { ok: true as const, value: current }
    }),
    setPaused: vi.fn(async (paused: boolean) => {
      current = {
        ...current,
        paused,
        state: paused ? "paused" : "running",
      }
      return { ok: true as const, value: current }
    }),
    updatePreferences: vi.fn(
      async (patch: DesktopMacRunnerPreferencesPatch) => {
        current = {
          ...current,
          preferences: {
            ...current.preferences,
            ...patch,
          },
          hardware: current.hardware
            ? {
                ...current.hardware,
                maxVmSlots: patch.maxVmSlots ?? current.hardware.maxVmSlots,
              }
            : null,
        }
        return { ok: true as const, value: current }
      }
    ),
    attest: vi.fn(async () => ({
      ok: true as const,
      value: ATTESTATION_REPORT,
    })),
    onStatus: vi.fn((callback: (status: DesktopMacRunnerStatus) => void) => {
      listener = callback
      return () => {
        listener = undefined
      }
    }),
  }

  window.dittoDesktop = {
    macRunner: raw as unknown as DittoDesktopMacRunnerAPI,
  } as never

  return {
    raw,
    push: (next: DesktopMacRunnerStatus) => {
      current = next
      listener?.(next)
    },
  }
}

const mount = () =>
  render(() => (
    <TranslationProvider translations={{}}>
      <DesktopMacRunner />
    </TranslationProvider>
  ))

describe("DesktopMacRunner", () => {
  beforeEach(() => {
    setTestFlags({})
    Object.values(apiMocks).forEach((fn) => fn.mockReset())
    apiMocks.getMacComputeStatus.mockResolvedValue(makeBackendStatus())
    apiMocks.requestMacComputeChallenge.mockResolvedValue({
      challenge: "challenge-abc",
      expiresAt: "2026-12-21T10:10:00.000Z",
      ttlSeconds: 300,
    })
    apiMocks.enrollMacComputeNode.mockResolvedValue(makeEnrollResponse())
    apiMocks.sendMacComputeHeartbeat.mockImplementation(
      async (input: { paused?: boolean; maxVmSlots?: number }) => ({
        node: makeNode({
          status: input.paused ? "paused" : "active",
          maxVmSlots: input.maxVmSlots ?? 1,
          availableVmSlots: input.maxVmSlots ?? 1,
        }),
        mode: "managed_sn118_gamma_credits",
        settlementAsset: "ditto_credits",
        cashPayoutSupported: false,
        sn118Netuid: 118,
      })
    )
    apiMocks.revokeMacComputeNode.mockResolvedValue({
      node: makeNode({
        status: "revoked",
        managedRegistrationStatus: "revoked",
      }),
      status: makeBackendStatus({
        managedRegistrationStatus: "revoked",
        nodes: [],
      }),
    })
  })

  afterEach(() => {
    cleanup()
    delete window.dittoDesktop
  })

  it("renders nothing outside desktop or when flag is off and sidecar is not installed", async () => {
    setTestFlags({ ditto_mac_compute: true })
    mount()
    expect(screen.queryByTestId("desktop-mac-runner")).toBeNull()
    cleanup()

    setTestFlags({})
    const { raw } = mountBridge(makeStatus())
    mount()
    await waitFor(() => expect(raw.status).toHaveBeenCalled())
    await Promise.resolve()
    expect(screen.queryByTestId("desktop-mac-runner")).toBeNull()
  })

  it("stays visible without the feature flag if already installed or enabled", async () => {
    mountBridge(activeRunningStatus())
    mount()
    expect(await screen.findByTestId("desktop-mac-runner-active")).toBeTruthy()
  })

  it("gracefully renders unsupported_platform notice on Intel or non-macOS hosts", async () => {
    setTestFlags({ ditto_mac_compute: true })
    mountBridge(
      makeStatus({
        supported: false,
        unsupportedReason: "unsupported_platform",
        platform: "darwin-x64",
        state: "unsupported_platform",
      })
    )
    mount()
    expect(
      await screen.findByTestId("desktop-mac-runner-unsupported")
    ).toBeTruthy()
    expect(screen.queryByTestId("desktop-mac-runner-setup-button")).toBeNull()
    expect(apiMocks.getMacComputeStatus).not.toHaveBeenCalled()
  })

  it("requires checking all 4 risk disclosures, installs sidecar, and enrolls with backend", async () => {
    setTestFlags({ ditto_mac_compute: true })
    apiMocks.getMacComputeStatus.mockResolvedValueOnce(
      makeBackendStatus({
        managedRegistrationStatus: "not_enrolled",
        nodes: [],
        pendingCreditsUsd: "0.00",
        lifetimeCreditsUsd: "0.00",
        lastSyncedAt: null,
      })
    )
    const { raw } = mountBridge(makeStatus())
    mount()

    const setupBtn = await screen.findByTestId(
      "desktop-mac-runner-setup-button"
    )
    fireEvent.click(setupBtn)

    expect(
      await screen.findByTestId("desktop-mac-runner-consent-panel")
    ).toBeTruthy()
    expect(screen.getByTestId("desktop-mac-runner-manifest-info")).toBeTruthy()

    const installBtn = screen.getByTestId(
      "desktop-mac-runner-install-button"
    ) as HTMLButtonElement
    expect(installBtn.disabled).toBe(true)

    const riskIds = [
      "separate_sidecar_bsl",
      "isolated_vm_workloads",
      "managed_sn118_gamma_credits",
      "hardware_power_beta_risks",
    ] as const

    for (let i = 0; i < riskIds.length; i += 1) {
      const label = screen.getByTestId(`desktop-mac-runner-risk-${riskIds[i]}`)
      const checkbox = label.querySelector(
        'input[type="checkbox"]'
      ) as HTMLInputElement
      expect(checkbox.checked).toBe(false)
      fireEvent.click(checkbox)
      expect(checkbox.checked).toBe(true)
      if (i < riskIds.length - 1) {
        expect(installBtn.disabled).toBe(true)
      }
    }

    await waitFor(() => expect(installBtn.disabled).toBe(false))
    fireEvent.click(installBtn)

    await waitFor(() =>
      expect(raw.install).toHaveBeenCalledWith({
        consentVersion: "mac-compute-v1",
        acknowledgedRiskIds: [...riskIds],
      })
    )
    await waitFor(() => {
      expect(apiMocks.requestMacComputeChallenge).toHaveBeenCalledTimes(1)
      expect(raw.attest).toHaveBeenCalledWith("challenge-abc")
      expect(apiMocks.enrollMacComputeNode).toHaveBeenCalledTimes(1)
    })

    expect(await screen.findByTestId("desktop-mac-runner-active")).toBeTruthy()
    await waitFor(() => {
      expect(
        screen.getByTestId("desktop-mac-runner-tier2-badge").textContent
      ).toBe("Tier 2 Verified")
      expect(
        screen.getByTestId("desktop-mac-runner-pool-badge").textContent
      ).toBe("Registered (Shadow / Tier 2)")
      expect(
        screen.getByTestId("desktop-mac-runner-node-id").textContent
      ).toContain("12345678…9999")
      expect(
        screen.getByTestId("desktop-mac-runner-pool-summary").textContent
      ).toContain("Shadow Mode (0% live emissions)")
      expect(
        screen.getByTestId("desktop-mac-runner-pending-credits").textContent
      ).toContain("$3.40")
      expect(
        screen.getByTestId("desktop-mac-runner-lifetime-credits").textContent
      ).toContain("$29.75")
    })
  })

  it("renders live synced status, Tier 2 verified/blocked posture, pause/resume, preferences, Re-attest & Sync, and best-effort revoke on uninstall", async () => {
    setTestFlags({ ditto_mac_compute: true })
    const { raw, push } = mountBridge(activeRunningStatus())
    mount()

    expect(
      (await screen.findByTestId("desktop-mac-runner-state-badge")).textContent
    ).toBe("Running")
    await waitFor(() =>
      expect(
        screen.getByTestId("desktop-mac-runner-tier2-badge").textContent
      ).toBe("Tier 2 Verified")
    )
    expect(
      screen.getByTestId("desktop-mac-runner-pool-badge").textContent
    ).toBe("Registered (Shadow / Tier 2)")
    expect(
      screen.getByTestId("desktop-mac-runner-hardware").textContent
    ).toContain("Apple M4 Pro")
    expect(
      screen.getByTestId("desktop-mac-runner-vm-slots").textContent
    ).toContain("0/1")
    expect(
      screen.getByTestId("desktop-mac-runner-credits-card").textContent
    ).toContain("Ditto Credits only")
    expect(
      screen.getByTestId("desktop-mac-runner-last-synced").textContent
    ).not.toContain("Not synced yet")

    // Re-attest & Sync triggers a fresh challenge -> attest -> enroll round trip.
    fireEvent.click(screen.getByTestId("desktop-mac-runner-sync-button"))
    await waitFor(() => {
      expect(apiMocks.requestMacComputeChallenge).toHaveBeenCalledTimes(1)
      expect(raw.attest).toHaveBeenCalledWith("challenge-abc")
      expect(apiMocks.enrollMacComputeNode).toHaveBeenCalledTimes(1)
    })

    // Push Tier 2 Blocked posture with reasons (fails closed immediately).
    push(
      activeRunningStatus({
        securityPosture: {
          tier2Eligible: false,
          highestEligibleTier: "tier1",
          blockingReasons: [
            "sip-disabled-or-unverified",
            "hardened-runtime-not-enabled",
          ],
          sipEnabled: false,
          ssvSealed: true,
          hardenedRuntime: false,
          secureEnclaveKeyBacked: true,
          collectedAt: "2026-12-21T10:05:00.000Z",
        },
      })
    )
    await waitFor(() => {
      expect(
        screen.getByTestId("desktop-mac-runner-tier2-badge").textContent
      ).toBe("Tier 2 Blocked")
      expect(
        screen.getByTestId("desktop-mac-runner-pool-badge").textContent
      ).toBe("Pending Tier 2 Verification")
    })
    const reasonsEl = screen.getByTestId("desktop-mac-runner-tier2-reasons")
    expect(reasonsEl.textContent).toContain("sip-disabled-or-unverified")
    expect(reasonsEl.textContent).toContain("hardened-runtime-not-enabled")

    // Pause -> Resume dispatches heartbeats
    const pauseBtn = screen.getByTestId("desktop-mac-runner-pause-button")
    fireEvent.click(pauseBtn)
    await waitFor(() => expect(raw.setPaused).toHaveBeenCalledWith(true))
    await waitFor(() =>
      expect(apiMocks.sendMacComputeHeartbeat).toHaveBeenCalledWith(
        expect.objectContaining({ status: "paused", paused: true }),
        expect.anything()
      )
    )
    await waitFor(() =>
      expect(
        screen.getByTestId("desktop-mac-runner-state-badge").textContent
      ).toBe("Paused")
    )
    fireEvent.click(screen.getByTestId("desktop-mac-runner-pause-button"))
    await waitFor(() => expect(raw.setPaused).toHaveBeenCalledWith(false))
    await waitFor(() =>
      expect(
        screen.getByTestId("desktop-mac-runner-state-badge").textContent
      ).toBe("Running")
    )

    // Update preferences: idle-only, pause-on-battery, max VM slots (slots sync heartbeat)
    const idleSwitch = screen.getByRole("switch", {
      name: "Idle-only scheduling",
    })
    await waitFor(() => expect(idleSwitch.hasAttribute("disabled")).toBe(false))
    fireEvent.click(idleSwitch)
    await waitFor(() =>
      expect(raw.updatePreferences).toHaveBeenCalledWith({ idleOnly: false })
    )
    const batterySwitch = screen.getByRole("switch", {
      name: "Pause on battery",
    })
    await waitFor(() =>
      expect(batterySwitch.hasAttribute("disabled")).toBe(false)
    )
    fireEvent.click(batterySwitch)
    await waitFor(() =>
      expect(raw.updatePreferences).toHaveBeenCalledWith({
        pauseOnBattery: false,
      })
    )
    const slots2Btn = screen.getByTestId("desktop-mac-runner-slots-2")
    await waitFor(() => expect(slots2Btn.hasAttribute("disabled")).toBe(false))
    fireEvent.click(slots2Btn)
    await waitFor(() =>
      expect(raw.updatePreferences).toHaveBeenCalledWith({ maxVmSlots: 2 })
    )
    await waitFor(() =>
      expect(apiMocks.sendMacComputeHeartbeat).toHaveBeenCalledWith(
        expect.objectContaining({ maxVmSlots: 2 }),
        expect.anything()
      )
    )
    await waitFor(() =>
      expect(
        screen.getByTestId("desktop-mac-runner-vm-slots").textContent
      ).toContain("0/2")
    )

    // Uninstall calls best-effort revoke BEFORE local uninstall.
    const callOrder: string[] = []
    apiMocks.revokeMacComputeNode.mockImplementationOnce(async () => {
      callOrder.push("revoke")
      return {
        node: makeNode({
          status: "revoked",
          managedRegistrationStatus: "revoked",
        }),
        status: makeBackendStatus({
          managedRegistrationStatus: "revoked",
          nodes: [],
        }),
      }
    })
    const origUninstall = raw.uninstall
    raw.uninstall = vi.fn(async () => {
      callOrder.push("uninstall")
      return origUninstall()
    })

    const uninstallBtn = screen.getByTestId(
      "desktop-mac-runner-uninstall-button"
    )
    await waitFor(() =>
      expect(uninstallBtn.hasAttribute("disabled")).toBe(false)
    )
    fireEvent.click(uninstallBtn)
    await waitFor(() => expect(callOrder).toEqual(["revoke", "uninstall"]))
    expect(
      await screen.findByTestId("desktop-mac-runner-not-installed")
    ).toBeTruthy()
  })

  it("shows Offline / Sync Error without leaking raw backend messages, allows retry, and never blocks uninstall when offline", async () => {
    setTestFlags({ ditto_mac_compute: true })
    apiMocks.getMacComputeStatus.mockRejectedValueOnce(
      new DittoBackendError({
        status: 503,
        code: "mac_compute_unavailable",
        message: "RAW_INTERNAL_POSTGRES_ERROR_SECRET",
      })
    )
    const { raw } = mountBridge(activeRunningStatus())
    mount()

    const syncErrorEl = await screen.findByTestId(
      "desktop-mac-runner-sync-error"
    )
    expect(
      screen.getByTestId("desktop-mac-runner-pool-badge").textContent
    ).toBe("Offline / Sync Error")
    expect(syncErrorEl.textContent).toContain("Couldn't sync Ditto Mac Compute")
    expect(syncErrorEl.textContent).toContain(
      "Try syncing again in a few minutes."
    )
    expect(syncErrorEl.textContent).not.toContain(
      "RAW_INTERNAL_POSTGRES_ERROR_SECRET"
    )

    // Retry sync recovers cleanly via challenge -> attest -> enroll.
    fireEvent.click(screen.getByTestId("desktop-mac-runner-retry-sync-button"))
    await waitFor(() =>
      expect(
        screen.getByTestId("desktop-mac-runner-pool-badge").textContent
      ).toBe("Registered (Shadow / Tier 2)")
    )
    expect(screen.queryByTestId("desktop-mac-runner-sync-error")).toBeNull()

    // Even if revoke fails offline, uninstall still succeeds cleanly.
    apiMocks.revokeMacComputeNode.mockRejectedValueOnce(
      new TypeError("Failed to fetch")
    )
    fireEvent.click(screen.getByTestId("desktop-mac-runner-uninstall-button"))
    await waitFor(() =>
      expect(apiMocks.revokeMacComputeNode).toHaveBeenCalled()
    )
    await waitFor(() => expect(raw.uninstall).toHaveBeenCalledTimes(1))
    expect(
      await screen.findByTestId("desktop-mac-runner-not-installed")
    ).toBeTruthy()
  })
})
