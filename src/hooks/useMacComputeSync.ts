import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  untrack,
} from "solid-js"
import {
  buildMacComputeHardwareInfo,
  enrollMacComputeNode,
  getMacComputeStatus,
  MAC_COMPUTE_SN118_NETUID,
  type MacComputeEnrollResponse,
  type MacComputeManagedRegistrationStatus,
  type MacComputeNodeView,
  type MacComputeStatusResponse,
  type MacComputeVerificationResult,
  requestMacComputeChallenge,
  revokeMacComputeNode,
  selectActiveMacComputeNode,
  sendMacComputeHeartbeat,
} from "@/api/macCompute"
import { useAuth } from "@/hooks/useAuth"
import { isRequestCancelledError } from "@/lib/errors"
import type {
  DesktopMacRunnerAttestationReport,
  DesktopMacRunnerStatus,
  DittoDesktopMacRunnerAPI,
} from "@/types/desktop"
import { getErrorCode, getErrorStatus } from "@/types/errors"

export const DEFAULT_MAC_COMPUTE_HEARTBEAT_INTERVAL_MS = 60_000

export function formatShortMacComputeNodeId(nodeId: string): string {
  const trimmed = nodeId.trim()
  if (trimmed.length <= 14) return trimmed
  return `${trimmed.slice(0, 8)}…${trimmed.slice(-4)}`
}

export type MacComputeSyncState =
  | "idle"
  | "syncing"
  | "synced"
  | "offline"
  | "error"

export interface MacComputeCreditsView {
  readonly mode: "managed_sn118_gamma_credits"
  readonly settlementAsset: "ditto_credits"
  readonly cashPayoutSupported: false
  readonly sn118Netuid: number
  readonly managedRegistrationStatus: MacComputeManagedRegistrationStatus
  readonly pendingCreditsUsd: string
  readonly lifetimeCreditsUsd: string
  readonly lastSyncedAt: string | null
  readonly platformEndpoint: string
}

export interface UseMacComputeSyncOptions {
  /** Reactive local sidecar status from `window.dittoDesktop.macRunner`. */
  readonly sidecarStatus: Accessor<DesktopMacRunnerStatus | undefined>
  /** Optional explicit preload bridge override (defaults to `window.dittoDesktop?.macRunner`). */
  readonly macRunnerApi?: DittoDesktopMacRunnerAPI
  /** Gate backend sync activity (defaults to true when supported or installed). */
  readonly enabled?: Accessor<boolean>
  /** Periodic heartbeat interval while running (defaults to 60s). */
  readonly heartbeatIntervalMs?: number
  /** Optional account UID override for tests or explicit scoping. */
  readonly expectedUserID?: Accessor<string | undefined>
}

export interface UseMacComputeSyncResult {
  readonly backendStatus: Accessor<MacComputeStatusResponse | null>
  readonly activeNode: Accessor<MacComputeNodeView | null>
  readonly lastVerification: Accessor<MacComputeVerificationResult | null>
  readonly syncState: Accessor<MacComputeSyncState>
  readonly syncError: Accessor<unknown | null>
  readonly syncErrorCode: Accessor<string | null>
  readonly syncing: Accessor<boolean>
  readonly effectiveRegistrationStatus: Accessor<MacComputeManagedRegistrationStatus>
  readonly effectiveTier2Eligible: Accessor<boolean | null>
  readonly effectiveBlockingReasons: Accessor<readonly string[]>
  readonly creditsSummary: Accessor<MacComputeCreditsView>
  readonly refreshStatus: () => Promise<MacComputeStatusResponse | null>
  readonly enrollOrReattest: (
    overrideStatus?: DesktopMacRunnerStatus
  ) => Promise<MacComputeEnrollResponse | null>
  readonly sendHeartbeat: (
    overrideStatus?: DesktopMacRunnerStatus,
    options?: { readonly includeAttestation?: boolean }
  ) => Promise<MacComputeNodeView | null>
  readonly syncNow: (overrideStatus?: DesktopMacRunnerStatus) => Promise<void>
  readonly syncLifecycleChange: (
    nextStatus: DesktopMacRunnerStatus
  ) => Promise<void>
  readonly revokeBestEffort: () => Promise<boolean>
}

/**
 * Deduplicates concurrent single-use challenge -> attest -> enroll flights per
 * account so the background desktop controller and open Settings panel never
 * race each other for a challenge nonce.
 */
const inFlightEnrollByAccount = new Map<
  string,
  Promise<MacComputeEnrollResponse>
>()

class MacRunnerAttestError extends Error {
  constructor(readonly code: string) {
    super("Local mac-runner attestation failed")
    this.name = "MacRunnerAttestError"
  }
}

function isNetworkOfflineError(error: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true
  }
  return (
    error instanceof Error &&
    /failed to fetch|networkerror|load failed|network request failed/i.test(
      error.message
    )
  )
}

function readAuthScope(overrideUid?: Accessor<string | undefined>): {
  readonly hasAuthProvider: boolean
  readonly uid: Accessor<string | undefined>
} {
  if (overrideUid) {
    return { hasAuthProvider: true, uid: overrideUid }
  }
  try {
    const auth = useAuth()
    return { hasAuthProvider: true, uid: () => auth.user()?.uid }
  } catch {
    return { hasAuthProvider: false, uid: () => undefined }
  }
}

function mergeUpdatedNodeIntoStatus(
  previous: MacComputeStatusResponse | null,
  updatedNode: MacComputeNodeView
): MacComputeStatusResponse {
  const existingNodes = previous?.nodes ?? []
  const idx = existingNodes.findIndex((n) => n.id === updatedNode.id)
  const nextNodes =
    idx >= 0
      ? existingNodes.map((n, i) => (i === idx ? updatedNode : n))
      : [updatedNode, ...existingNodes]

  const lastSyncedAt =
    updatedNode.lastHeartbeatAt ??
    updatedNode.lastAttestationAt ??
    previous?.lastSyncedAt ??
    new Date().toISOString()

  return {
    mode: previous?.mode ?? "managed_sn118_gamma_credits",
    settlementAsset: "ditto_credits",
    cashPayoutSupported: false,
    sn118Netuid: previous?.sn118Netuid ?? MAC_COMPUTE_SN118_NETUID,
    managedRegistrationStatus: updatedNode.managedRegistrationStatus,
    pendingCreditsUsd: previous?.pendingCreditsUsd ?? "0.00",
    lifetimeCreditsUsd: previous?.lifetimeCreditsUsd ?? "0.00",
    lastSyncedAt,
    platformEndpoint:
      previous?.platformEndpoint ?? "/api/v5/mac-compute/status",
    nodes: nextNodes,
  }
}

function isSidecarReadyToEnroll(
  status: DesktopMacRunnerStatus | undefined
): status is DesktopMacRunnerStatus {
  return Boolean(
    status &&
    status.supported &&
    status.installed &&
    status.running &&
    status.consentValid &&
    status.consent
  )
}

/**
 * Orchestrates live backend synchronization between Ditto Desktop's local
 * `mac-runner` sidecar (`window.dittoDesktop.macRunner`) and Ditto Backend's
 * `/api/v5/mac-compute/*` v5 API:
 *
 * 1. Fetches live credits, SN118 pool standing, and enrolled nodes (`GET /status`).
 * 2. Runs single-use `POST /challenge` -> local Secure Enclave `attest(challenge)`
 *    -> `POST /enroll` when opted in and running (or on manual Re-attest & Sync).
 * 3. Sends periodic & lifecycle-triggered `POST /heartbeat` updates (slots,
 *    paused/active state) and refreshes status/credits.
 * 4. Best-effort `POST /revoke` before local sidecar uninstall so uninstall
 *    never blocks when offline.
 */
export function useMacComputeSync(
  options: UseMacComputeSyncOptions
): UseMacComputeSyncResult {
  const api = () => options.macRunnerApi ?? window.dittoDesktop?.macRunner
  const authScope = readAuthScope(options.expectedUserID)
  const heartbeatIntervalMs =
    options.heartbeatIntervalMs ?? DEFAULT_MAC_COMPUTE_HEARTBEAT_INTERVAL_MS

  const [backendStatus, setBackendStatus] =
    createSignal<MacComputeStatusResponse | null>(null)
  const [lastVerification, setLastVerification] =
    createSignal<MacComputeVerificationResult | null>(null)
  const [syncState, setSyncState] = createSignal<MacComputeSyncState>("idle")
  const [syncError, setSyncError] = createSignal<unknown | null>(null)
  const [inFlightCount, setInFlightCount] = createSignal(0)
  const [rememberedNodeId, setRememberedNodeId] = createSignal<string | null>(
    null
  )
  const [rememberedFingerprint, setRememberedFingerprint] = createSignal<
    string | null
  >(null)

  let epoch = 0
  let autoEnrollAttemptedForKey: string | null = null
  let initialStatusFetchedForEpoch = -1

  const syncing = createMemo(() => inFlightCount() > 0)

  const canAuthenticate = createMemo(() =>
    authScope.hasAuthProvider ? Boolean(authScope.uid()) : true
  )

  const syncEnabled = createMemo(() => {
    if (!api() || !canAuthenticate()) return false
    if (options.enabled) return options.enabled()
    const current = options.sidecarStatus()
    return Boolean(current?.supported || current?.installed || current?.enabled)
  })

  const activeNode = createMemo<MacComputeNodeView | null>(() => {
    const status = backendStatus()
    if (!status) return null
    return selectActiveMacComputeNode(status.nodes, {
      nodeId: rememberedNodeId(),
      nodeFingerprint: rememberedFingerprint(),
    })
  })

  const syncErrorCode = createMemo<string | null>(() => {
    const err = syncError()
    if (!err) return null
    if (err instanceof MacRunnerAttestError) return err.code
    return getErrorCode(err) ?? null
  })

  const effectiveRegistrationStatus =
    createMemo<MacComputeManagedRegistrationStatus>(() => {
      const remote = backendStatus()
      const node = activeNode()
      if (node) return node.managedRegistrationStatus
      if (remote) return remote.managedRegistrationStatus
      return (
        options.sidecarStatus()?.credits.managedRegistrationStatus ??
        "not_enrolled"
      )
    })

  const effectiveTier2Eligible = createMemo<boolean | null>(() => {
    const node = activeNode()
    const localPosture = options.sidecarStatus()?.securityPosture
    if (node && localPosture) {
      return node.tier2Eligible && localPosture.tier2Eligible
    }
    if (node) return node.tier2Eligible
    if (localPosture) return localPosture.tier2Eligible
    return null
  })

  const effectiveBlockingReasons = createMemo<readonly string[]>(() => {
    const reasons: string[] = []
    const seen = new Set<string>()
    const add = (items?: readonly string[]) => {
      if (!items) return
      for (const item of items) {
        const trimmed = item.trim()
        if (!trimmed || seen.has(trimmed)) continue
        seen.add(trimmed)
        reasons.push(trimmed)
      }
    }

    const node = activeNode()
    if (node && (!node.tier2Eligible || node.blockingReasons.length > 0)) {
      add(node.blockingReasons)
    }
    const verification = lastVerification()
    if (verification && !verification.valid) {
      add(verification.blockingReasons)
    }
    const localPosture = options.sidecarStatus()?.securityPosture
    if (localPosture && !localPosture.tier2Eligible) {
      add(localPosture.blockingReasons)
    }
    return reasons
  })

  const creditsSummary = createMemo<MacComputeCreditsView>(() => {
    const remote = backendStatus()
    const localCredits = options.sidecarStatus()?.credits
    return {
      mode: "managed_sn118_gamma_credits",
      settlementAsset: "ditto_credits",
      cashPayoutSupported: false,
      sn118Netuid:
        remote?.sn118Netuid ??
        localCredits?.sn118Netuid ??
        MAC_COMPUTE_SN118_NETUID,
      managedRegistrationStatus: effectiveRegistrationStatus(),
      pendingCreditsUsd:
        remote?.pendingCreditsUsd ?? localCredits?.pendingCreditsUsd ?? "0.00",
      lifetimeCreditsUsd:
        remote?.lifetimeCreditsUsd ??
        localCredits?.lifetimeCreditsUsd ??
        "0.00",
      lastSyncedAt: remote?.lastSyncedAt ?? localCredits?.lastSyncedAt ?? null,
      platformEndpoint:
        remote?.platformEndpoint ??
        localCredits?.platformEndpoint ??
        "/api/v5/mac-compute/status",
    }
  })

  function enrollAttemptKey(
    capturedEpoch: number,
    installedVersion: string | null | undefined,
    consentAckAt: string | null | undefined
  ): string {
    return `${capturedEpoch}:${installedVersion ?? ""}:${consentAckAt ?? ""}`
  }

  function currentAccountKey(): string {
    return untrack(() => authScope.uid()) ?? "__anonymous__"
  }

  function recordSyncError(error: unknown, capturedEpoch: number): void {
    if (capturedEpoch !== epoch || isRequestCancelledError(error)) return
    setSyncError(error)
    setSyncState(isNetworkOfflineError(error) ? "offline" : "error")
  }

  function applyStatusResponse(
    status: MacComputeStatusResponse,
    capturedEpoch: number
  ): void {
    if (capturedEpoch !== epoch) return
    setBackendStatus(status)
    const matched = selectActiveMacComputeNode(status.nodes, {
      nodeId: untrack(rememberedNodeId),
      nodeFingerprint: untrack(rememberedFingerprint),
    })
    if (matched) {
      setRememberedNodeId(matched.id)
      setRememberedFingerprint(matched.nodeFingerprint)
    } else if (status.nodes.length === 0) {
      setRememberedNodeId(null)
      setRememberedFingerprint(null)
    }
    setSyncError(null)
    setSyncState("synced")
  }

  async function refreshStatus(): Promise<MacComputeStatusResponse | null> {
    if (!untrack(canAuthenticate)) return null
    const capturedEpoch = epoch
    const expectedUserID = untrack(() => authScope.uid())
    setInFlightCount((n) => n + 1)
    setSyncState((prev) => (prev === "synced" ? prev : "syncing"))
    try {
      const status = await getMacComputeStatus({ expectedUserID })
      if (capturedEpoch !== epoch) return null
      initialStatusFetchedForEpoch = capturedEpoch
      if (status === null) {
        setBackendStatus(null)
        setRememberedNodeId(null)
        setRememberedFingerprint(null)
        setSyncError(null)
        setSyncState("idle")
        return null
      }
      applyStatusResponse(status, capturedEpoch)
      return status
    } catch (error) {
      recordSyncError(error, capturedEpoch)
      return null
    } finally {
      setInFlightCount((n) => Math.max(0, n - 1))
    }
  }

  async function enrollOrReattest(
    overrideStatus?: DesktopMacRunnerStatus
  ): Promise<MacComputeEnrollResponse | null> {
    const runnerApi = api()
    const localStatus = overrideStatus ?? untrack(options.sidecarStatus)
    if (
      !runnerApi ||
      !untrack(canAuthenticate) ||
      !isSidecarReadyToEnroll(localStatus) ||
      !localStatus.consent
    ) {
      return null
    }

    const capturedEpoch = epoch
    const expectedUserID = untrack(() => authScope.uid())
    const accountKey = currentAccountKey()
    autoEnrollAttemptedForKey = enrollAttemptKey(
      capturedEpoch,
      localStatus.installedVersion,
      localStatus.consent.acknowledgedAt
    )

    setInFlightCount((n) => n + 1)
    setSyncState("syncing")
    setSyncError(null)

    try {
      let flight = inFlightEnrollByAccount.get(accountKey)
      if (!flight) {
        flight = (async () => {
          const { challenge } = await requestMacComputeChallenge({
            expectedUserID,
          })
          const attestRes = await runnerApi.attest(challenge)
          if (!attestRes?.ok) {
            const mappedCode =
              attestRes?.code && attestRes.code.startsWith("mac_compute_")
                ? attestRes.code
                : "mac_compute_attestation_failed"
            throw new MacRunnerAttestError(mappedCode)
          }
          const hardware = buildMacComputeHardwareInfo(
            localStatus.hardware,
            localStatus.preferences
          )
          return enrollMacComputeNode(
            {
              challenge,
              consent: localStatus.consent!,
              attestation: attestRes.value,
              hardware,
            },
            { expectedUserID }
          )
        })()
        inFlightEnrollByAccount.set(accountKey, flight)
        void flight.finally(() => {
          if (inFlightEnrollByAccount.get(accountKey) === flight) {
            inFlightEnrollByAccount.delete(accountKey)
          }
        })
      }

      const enrolled = await flight
      if (capturedEpoch !== epoch) return null

      setRememberedNodeId(enrolled.node.id)
      setRememberedFingerprint(enrolled.node.nodeFingerprint)
      setLastVerification(enrolled.verification)
      applyStatusResponse(enrolled, capturedEpoch)
      return enrolled
    } catch (error) {
      recordSyncError(error, capturedEpoch)
      return null
    } finally {
      setInFlightCount((n) => Math.max(0, n - 1))
    }
  }

  async function sendHeartbeat(
    overrideStatus?: DesktopMacRunnerStatus,
    heartbeatOptions?: { readonly includeAttestation?: boolean }
  ): Promise<MacComputeNodeView | null> {
    const runnerApi = api()
    const localStatus = overrideStatus ?? untrack(options.sidecarStatus)
    if (!runnerApi || !untrack(canAuthenticate) || !localStatus) return null

    if (!localStatus.running) {
      const node = untrack(activeNode)
      if (!node) return null
      const capturedEpoch = epoch
      const expectedUserID = untrack(() => authScope.uid())
      const hardware = buildMacComputeHardwareInfo(
        localStatus.hardware,
        localStatus.preferences
      )
      setInFlightCount((n) => n + 1)
      try {
        const res = await sendMacComputeHeartbeat(
          {
            nodeId: node.id,
            nodeFingerprint: node.nodeFingerprint,
            status: "drained",
            paused: true,
            maxVmSlots: hardware.maxVmSlots,
            activeVmSlots: 0,
            availableVmSlots: 0,
            hardware,
          },
          { expectedUserID }
        )
        if (capturedEpoch !== epoch) return null
        setBackendStatus((prev) => mergeUpdatedNodeIntoStatus(prev, res.node))
        setSyncError(null)
        setSyncState("synced")
        return res.node
      } catch (error) {
        recordSyncError(error, capturedEpoch)
        return null
      } finally {
        setInFlightCount((n) => Math.max(0, n - 1))
      }
    }

    if (!isSidecarReadyToEnroll(localStatus)) return null

    const currentNode = untrack(activeNode)
    const targetNodeId = currentNode?.id ?? untrack(rememberedNodeId)
    const targetFingerprint =
      currentNode?.nodeFingerprint ?? untrack(rememberedFingerprint)

    // If not enrolled yet on the backend, enroll via full attestation first.
    if (!targetNodeId && !targetFingerprint) {
      const enrolled = await enrollOrReattest(localStatus)
      return enrolled?.node ?? null
    }

    const capturedEpoch = epoch
    const expectedUserID = untrack(() => authScope.uid())
    const hardware = buildMacComputeHardwareInfo(
      localStatus.hardware,
      localStatus.preferences
    )

    setInFlightCount((n) => n + 1)
    try {
      let challenge: string | undefined
      let attestation: DesktopMacRunnerAttestationReport | undefined
      if (heartbeatOptions?.includeAttestation) {
        const issued = await requestMacComputeChallenge({ expectedUserID })
        const attestRes = await runnerApi.attest(issued.challenge)
        if (!attestRes?.ok) {
          const mappedCode =
            attestRes?.code && attestRes.code.startsWith("mac_compute_")
              ? attestRes.code
              : "mac_compute_attestation_failed"
          throw new MacRunnerAttestError(mappedCode)
        }
        challenge = issued.challenge
        attestation = attestRes.value
      }

      const res = await sendMacComputeHeartbeat(
        {
          ...(targetNodeId ? { nodeId: targetNodeId } : {}),
          ...(targetFingerprint ? { nodeFingerprint: targetFingerprint } : {}),
          status: localStatus.paused ? "paused" : "active",
          paused: localStatus.paused,
          maxVmSlots: hardware.maxVmSlots,
          activeVmSlots: hardware.activeVmSlots,
          availableVmSlots: hardware.availableVmSlots,
          hardware,
          ...(challenge ? { challenge } : {}),
          ...(attestation ? { attestation } : {}),
        },
        { expectedUserID }
      )
      if (capturedEpoch !== epoch) return null
      setRememberedNodeId(res.node.id)
      setRememberedFingerprint(res.node.nodeFingerprint)
      setBackendStatus((prev) => mergeUpdatedNodeIntoStatus(prev, res.node))
      setSyncError(null)
      setSyncState("synced")
      return res.node
    } catch (error) {
      if (capturedEpoch !== epoch) return null
      const code = getErrorCode(error)
      const status = getErrorStatus(error)
      // If the backend node was revoked or cleared while local sidecar is
      // actively running with valid consent, re-enroll cleanly.
      if (
        code === "mac_compute_node_not_found" ||
        code === "mac_compute_node_revoked" ||
        status === 404
      ) {
        setRememberedNodeId(null)
        setRememberedFingerprint(null)
        const reenrolled = await enrollOrReattest(localStatus)
        return reenrolled?.node ?? null
      }
      recordSyncError(error, capturedEpoch)
      return null
    } finally {
      setInFlightCount((n) => Math.max(0, n - 1))
    }
  }

  async function syncNow(
    overrideStatus?: DesktopMacRunnerStatus
  ): Promise<void> {
    const localStatus = overrideStatus ?? untrack(options.sidecarStatus)
    if (isSidecarReadyToEnroll(localStatus)) {
      await enrollOrReattest(localStatus)
      return
    }
    await refreshStatus()
  }

  async function syncLifecycleChange(
    nextStatus: DesktopMacRunnerStatus
  ): Promise<void> {
    if (!untrack(canAuthenticate)) return
    if (isSidecarReadyToEnroll(nextStatus)) {
      if (!untrack(activeNode) && !untrack(rememberedNodeId)) {
        await enrollOrReattest(nextStatus)
      } else {
        await sendHeartbeat(nextStatus)
      }
      return
    }
    if (untrack(activeNode) || untrack(rememberedNodeId)) {
      await sendHeartbeat(nextStatus)
    }
  }

  async function revokeBestEffort(): Promise<boolean> {
    if (!untrack(canAuthenticate)) return false
    const node = untrack(activeNode)
    const nodeId = node?.id ?? untrack(rememberedNodeId) ?? undefined
    const nodeFingerprint =
      node?.nodeFingerprint ?? untrack(rememberedFingerprint) ?? undefined

    // Attempt revoke when we have a known node or the sidecar was installed /
    // previously enrolled; backend falls back to the user's single active node
    // when nodeId and nodeFingerprint are omitted.
    if (
      !nodeId &&
      !nodeFingerprint &&
      !untrack(options.sidecarStatus)?.installed &&
      untrack(effectiveRegistrationStatus) === "not_enrolled"
    ) {
      return false
    }

    const capturedEpoch = epoch
    const expectedUserID = untrack(() => authScope.uid())
    setInFlightCount((n) => n + 1)
    try {
      const res = await revokeMacComputeNode(
        {
          ...(nodeId ? { nodeId } : {}),
          ...(nodeFingerprint ? { nodeFingerprint } : {}),
        },
        { expectedUserID }
      )
      if (capturedEpoch !== epoch) return true
      setRememberedNodeId(null)
      setRememberedFingerprint(null)
      setLastVerification(null)
      autoEnrollAttemptedForKey = null
      applyStatusResponse(res.status, capturedEpoch)
      return true
    } catch {
      // Revoke during uninstall is strictly best-effort so local uninstall
      // never blocks if offline or if the node was already revoked.
      if (capturedEpoch === epoch) {
        setRememberedNodeId(null)
        setRememberedFingerprint(null)
        setLastVerification(null)
      }
      return false
    } finally {
      setInFlightCount((n) => Math.max(0, n - 1))
    }
  }

  // Account-scope reset + initial status load + online reconnection handler.
  createEffect(
    () => ({
      active: syncEnabled(),
      uid: authScope.uid() ?? null,
    }),
    ({ active }) => {
      epoch += 1
      const capturedEpoch = epoch
      autoEnrollAttemptedForKey = null
      initialStatusFetchedForEpoch = -1

      setBackendStatus(null)
      setLastVerification(null)
      setSyncError(null)
      setRememberedNodeId(null)
      setRememberedFingerprint(null)
      setSyncState("idle")

      if (!active) return

      void refreshStatus()

      const onOnline = () => {
        if (capturedEpoch !== epoch) return
        autoEnrollAttemptedForKey = null
        const current = untrack(options.sidecarStatus)
        if (isSidecarReadyToEnroll(current)) {
          void sendHeartbeat(current).then(() => refreshStatus())
        } else {
          void refreshStatus()
        }
      }

      window.addEventListener("online", onOnline)
      return () => {
        window.removeEventListener("online", onOnline)
      }
    }
  )

  // Auto-enroll once when local sidecar is running with valid consent and no
  // backend node is enrolled yet (after initial status check completes).
  createEffect(
    () => {
      const active = syncEnabled()
      const current = options.sidecarStatus()
      const remote = backendStatus()
      const loading = syncing()
      const ready = isSidecarReadyToEnroll(current)
      return {
        active,
        ready,
        installedVersion: current?.installedVersion ?? null,
        consentAckAt: current?.consent?.acknowledgedAt ?? null,
        hasNode: Boolean(
          remote &&
          selectActiveMacComputeNode(remote.nodes, {
            nodeId: rememberedNodeId(),
            nodeFingerprint: rememberedFingerprint(),
          })
        ),
        loading,
      }
    },
    (state) => {
      if (!state.active || !state.ready || state.hasNode || state.loading) {
        return
      }
      if (initialStatusFetchedForEpoch !== epoch) return
      const key = enrollAttemptKey(
        epoch,
        state.installedVersion,
        state.consentAckAt
      )
      if (autoEnrollAttemptedForKey === key) return
      autoEnrollAttemptedForKey = key
      void enrollOrReattest()
    }
  )

  // Periodic heartbeat + status/credits refresh while sidecar is running.
  createEffect(
    () => ({
      active: syncEnabled(),
      running: isSidecarReadyToEnroll(options.sidecarStatus()),
      uid: authScope.uid() ?? null,
    }),
    ({ active, running }) => {
      if (!active || !running || heartbeatIntervalMs <= 0) return
      const capturedEpoch = epoch
      const timer = setInterval(() => {
        if (capturedEpoch !== epoch) return
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          setSyncState("offline")
          return
        }
        void sendHeartbeat().then((node) => {
          if (node && capturedEpoch === epoch) {
            void refreshStatus()
          }
        })
      }, heartbeatIntervalMs)
      return () => {
        clearInterval(timer)
      }
    }
  )

  return {
    backendStatus,
    activeNode,
    lastVerification,
    syncState,
    syncError,
    syncErrorCode,
    syncing,
    effectiveRegistrationStatus,
    effectiveTier2Eligible,
    effectiveBlockingReasons,
    creditsSummary,
    refreshStatus,
    enrollOrReattest,
    sendHeartbeat,
    syncNow,
    syncLifecycleChange,
    revokeBestEffort,
  }
}
