import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { FLAG_SOVEREIGN_MEMORY } from "@/api/features"
import {
  SOVEREIGN_STATUS_URL,
  sovereignHttpTransport,
  type SovereignStatus,
  SovereignStatusSchema,
  type SovereignTransport,
} from "@/api/sovereignMemory"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { getPlatformString } from "@/lib/platform"
import { useSecretMutation } from "@/lib/useSecretMutation"
import type { RosterDevice } from "@heyditto/sovereign-memory/dse1"
import {
  createBrowserDeviceStore,
  type DevicePlatform,
  requestPersistentStorage,
  type SovereignDeviceStore,
  type StorageTier,
} from "@heyditto/sovereign-memory/opfsStore"
import { joinWithPasskey } from "@heyditto/sovereign-memory/unlock"
import { withDeviceLock } from "@heyditto/sovereign-memory/deviceLock"
import { pinnedLaunchMeasure } from "@heyditto/sovereign-memory/shamir"
import {
  deviceStanding,
  type EnrollResult,
  enrollSovereignVault,
  loadVerifiedRoster,
  type PasskeyFactorInput,
  type QuorumInput,
  restoreFromRecovery,
  type RestoreResult,
  revokeDeviceAndRotate,
  type RevokeResult,
  VaultError,
} from "@heyditto/sovereign-memory/vault"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const SOVEREIGN_STATUS_KEY = "sovereignStatus"
export const SOVEREIGN_ROSTER_KEY = "sovereignRoster"
export const SOVEREIGN_DEVICE_KEY = "sovereignLocalDevice"

/** 2-of-n: any two brokers in different zones can rebuild a key. */
export const DEFAULT_QUORUM_THRESHOLD = 2

const transport: SovereignTransport = sovereignHttpTransport
let deviceStore: SovereignDeviceStore | null = null
export const sovereignDeviceStore = () =>
  (deviceStore ??= createBrowserDeviceStore())

export const sovereignPlatform = (): DevicePlatform => {
  const platform = getPlatformString()
  return platform === "pwa" ? "web" : platform
}

export function useSovereignMemoryEnabled(): Accessor<boolean> {
  return useFeature(FLAG_SOVEREIGN_MEMORY)
}

export function useSovereignStatus(enabled: Accessor<boolean>) {
  return useDittoQuery({
    queryKey: SOVEREIGN_STATUS_KEY,
    url: SOVEREIGN_STATUS_URL,
    schema: SovereignStatusSchema,
    enabled,
    staleTime: 30_000,
  })
}

/**
 * The quorum a fresh status allows, or null. Offered only when the relay has
 * brokers and this build pins an enclave measurement to bind the shares to.
 */
export function quorumFromStatus(
  status: Pick<SovereignStatus, "mpcAvailable" | "mpcBrokers">,
  threshold = DEFAULT_QUORUM_THRESHOLD
): QuorumInput | null {
  const pinnedMeasure = pinnedLaunchMeasure()
  if (!status.mpcAvailable || !pinnedMeasure) return null
  if (status.mpcBrokers.length < Math.max(3, threshold)) return null
  return { threshold, brokers: status.mpcBrokers, pinnedMeasure }
}

/** A roster already verified against the root identity, as plain data. */
export interface VerifiedRosterView {
  rootIdentityPub: string
  devices: RosterDevice[]
}

/**
 * Fetch the keybag and verify its roster hash chain and signatures inside the
 * query function, so the UI only ever renders a roster that passed
 * `verifyRoster` and receives plain objects (no proxy feeds back into a key).
 * A device that holds the vault verifies against the root identity it pinned
 * at enrollment, not the one the relay sends now.
 */
export function useSovereignRoster(enabled: Accessor<boolean>) {
  const { user } = useAuth()
  return useQuery(() => ({
    queryKey: [SOVEREIGN_ROSTER_KEY, user()?.uid ?? ""],
    enabled: enabled() && !!user()?.uid,
    staleTime: 30_000,
    retry: false,
    queryFn: async (): Promise<VerifiedRosterView> => {
      const uid = user()?.uid ?? ""
      const keybag = await transport.keybag()
      const device = await sovereignDeviceStore().loadDevice(uid)
      let pinned = device?.identityPub
      if (device && pinned !== keybag.rootIdentityPub) {
        const standing = await deviceStanding(sovereignDeviceStore(), device)
        // A setup of this app that never became a vault pins nothing.
        if (standing === "pending") pinned = undefined
        // An older app's setup may be such a leftover too. Only opening the
        // vault can tell, so say that and check nothing against either root.
        if (standing === "unknown") throw new VaultError("keybag_mismatch")
      }
      const roster = await loadVerifiedRoster(keybag, uid, pinned)
      return {
        rootIdentityPub: pinned ?? keybag.rootIdentityPub,
        devices: [...roster.devices.values()].map((device) => ({ ...device })),
      }
    },
  }))
}

export interface LocalDeviceView {
  deviceId: string | null
  platform: DevicePlatform
  tier: StorageTier
  /** A revocation this device started whose key rotation has not finished. */
  pendingJoin?: boolean
  /** The device here was never confirmed as part of a vault. */
  leftover?: boolean
  pendingRevocation: string | null
  inferenceMode: "local" | "cloud_zdr"
}

export function useLocalSovereignDevice(enabled: Accessor<boolean>) {
  const { user } = useAuth()
  return useQuery(() => ({
    queryKey: [SOVEREIGN_DEVICE_KEY, user()?.uid ?? ""],
    enabled: enabled() && !!user()?.uid,
    staleTime: Infinity,
    retry: false,
    queryFn: async (): Promise<LocalDeviceView> => {
      const uid = user()?.uid ?? ""
      const device = uid ? await sovereignDeviceStore().loadDevice(uid) : null
      const state = uid ? await sovereignDeviceStore().loadState(uid) : null
      return {
        deviceId: device?.deviceId ?? null,
        platform: sovereignPlatform(),
        tier: await sovereignDeviceStore().storageTier(),
        pendingJoin: !!device && state?.pendingJoin === device.deviceId,
        leftover:
          !!device &&
          (await deviceStanding(sovereignDeviceStore(), device)) !==
            "confirmed",
        pendingRevocation: state?.pendingRotation?.targetDeviceId ?? null,
        inferenceMode: state?.inferenceMode === "local" ? "local" : "cloud_zdr",
      }
    },
  }))
}

function useInvalidateSovereign() {
  const client = useQueryClient()
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["secrets", "keyring"] }),
      client.invalidateQueries({ queryKey: [SOVEREIGN_STATUS_KEY] }),
      client.invalidateQueries({ queryKey: [SOVEREIGN_ROSTER_KEY] }),
      client.invalidateQueries({ queryKey: [SOVEREIGN_DEVICE_KEY] }),
    ])
}

export interface EnrollVars {
  recoveryCode: string
  passphrase?: string
  passkey?: PasskeyFactorInput
  /** Opt into the attested enclave quorum. */
  quorum?: boolean
  /** Keys for sovereign spaces alone: the rest of the account stays as it is. */
  spacesOnly?: boolean
}

export function useEnrollSovereign() {
  const { user } = useAuth()
  const invalidate = useInvalidateSovereign()
  return useSecretMutation(() => ({
    mutationFn: async (vars: EnrollVars): Promise<EnrollResult> => {
      const uid = user()?.uid
      if (!uid) throw new Error("not signed in")
      // Re-read the relay: a quorum the card offered from a cached status
      // that is no longer available stops enrollment instead of silently
      // enrolling without it. Keys for spaces alone never have one.
      const quorum =
        vars.quorum && !vars.spacesOnly
          ? quorumFromStatus(await transport.status(uid))
          : null
      if (vars.quorum && !quorum)
        throw new VaultError("quorum_reseal_unavailable")
      // Without it, another tab could replace the keys while the vault is made.
      if (!navigator.locks?.request) throw new VaultError("no_tab_lock")
      void requestPersistentStorage()
      return withDeviceLock(uid, () =>
        enrollSovereignVault({
          uid,
          transport,
          store: sovereignDeviceStore(),
          platform: sovereignPlatform(),
          kgId: vars.spacesOnly ? undefined : `user_memories_${uid}`,
          recoveryCode: vars.recoveryCode,
          passphrase: vars.passphrase,
          passkey: vars.passkey,
          quorum: quorum ?? undefined,
        })
      )
    },
    onSettled: () => invalidate(),
  }))
}

export function useRestoreSovereign() {
  const { user } = useAuth()
  const invalidate = useInvalidateSovereign()
  return useSecretMutation(() => ({
    mutationFn: async (
      vars: { code: string } | { passkey: true }
    ): Promise<RestoreResult> => {
      const uid = user()?.uid
      if (!uid) throw new Error("not signed in")
      void requestPersistentStorage()
      if ("passkey" in vars)
        return joinWithPasskey({
          uid,
          store: sovereignDeviceStore(),
          transport,
          platform: sovereignPlatform(),
          current: () => user()?.uid === uid,
        })
      return withDeviceLock(uid, () =>
        restoreFromRecovery({
          uid,
          code: vars.code,
          transport,
          store: sovereignDeviceStore(),
          platform: sovereignPlatform(),
          kgIds: [`user_memories_${uid}`],
        })
      )
    },
    onSettled: () => invalidate(),
  }))
}

export function useRevokeSovereignDevice() {
  const { user } = useAuth()
  const invalidate = useInvalidateSovereign()
  return useMutation(() => ({
    mutationFn: async (vars: { deviceId: string }): Promise<RevokeResult> => {
      const uid = user()?.uid
      if (!uid) throw new Error("not signed in")
      const status = await transport.status(uid)
      // An enclave quorum must be resealed to the new epoch, or the rotation
      // would silently delete it: refuse before anything changes.
      let quorum: (QuorumInput & { required: boolean }) | undefined
      if (status.mpcQuorums > 0) {
        const available = quorumFromStatus(status)
        if (!available) throw new VaultError("quorum_reseal_unavailable")
        quorum = { ...available, required: true }
      }
      return withDeviceLock(uid, () =>
        revokeDeviceAndRotate({
          uid,
          transport,
          store: sovereignDeviceStore(),
          targetDeviceId: vars.deviceId,
          quorum,
        })
      )
    },
    onSettled: () => invalidate(),
  }))
}
