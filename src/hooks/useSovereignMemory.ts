import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { FLAG_SOVEREIGN_MEMORY } from "@/api/features"
import {
  type DevicePlatform,
  SOVEREIGN_STATUS_URL,
  sovereignHttpTransport,
  SovereignStatusSchema,
  type SovereignTransport,
} from "@/api/sovereignMemory"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { getPlatformString } from "@/lib/platform"
import type { RosterDevice } from "@/lib/sovereign/dse1"
import {
  createBrowserDeviceStore,
  requestPersistentStorage,
  type SovereignDeviceStore,
  type StorageTier,
} from "@/lib/sovereign/opfsStore"
import { pinnedLaunchMeasure } from "@/lib/sovereign/shamir"
import {
  type EnrollResult,
  enrollSovereignVault,
  loadVerifiedRoster,
  type PasskeyFactorInput,
  restoreFromRecovery,
  type RestoreResult,
  revokeDeviceAndRotate,
} from "@/lib/sovereign/vault"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const SOVEREIGN_STATUS_KEY = "sovereignStatus"
export const SOVEREIGN_ROSTER_KEY = "sovereignRoster"
export const SOVEREIGN_DEVICE_KEY = "sovereignLocalDevice"

const transport: SovereignTransport = sovereignHttpTransport
let deviceStore: SovereignDeviceStore | null = null
const store = () => (deviceStore ??= createBrowserDeviceStore())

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

/** A roster already verified against the root identity, as plain data. */
export interface VerifiedRosterView {
  identityPub: string
  devices: RosterDevice[]
}

/**
 * Fetch the keybag and verify its roster hash chain and signatures inside the
 * query function, so the UI only ever renders a roster that passed
 * `verifyRoster` and receives plain objects (no proxy feeds back into a key).
 */
export function useSovereignRoster(enabled: Accessor<boolean>) {
  const { user } = useAuth()
  return useQuery(() => ({
    queryKey: [SOVEREIGN_ROSTER_KEY, user()?.uid ?? ""],
    enabled: enabled() && !!user()?.uid,
    staleTime: 30_000,
    retry: false,
    queryFn: async (): Promise<VerifiedRosterView> => {
      const keybag = await transport.keybag()
      const roster = await loadVerifiedRoster(keybag)
      return {
        identityPub: keybag.identityPub,
        devices: [...roster.devices.values()].map((device) => ({ ...device })),
      }
    },
  }))
}

export interface LocalDeviceView {
  deviceId: string | null
  platform: DevicePlatform
  tier: StorageTier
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
      const device = uid ? await store().loadDevice(uid) : null
      return {
        deviceId: device?.deviceId ?? null,
        platform: sovereignPlatform(),
        tier: await store().storageTier(),
      }
    },
  }))
}

function useInvalidateSovereign() {
  const client = useQueryClient()
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: [SOVEREIGN_STATUS_KEY] }),
      client.invalidateQueries({ queryKey: [SOVEREIGN_ROSTER_KEY] }),
      client.invalidateQueries({ queryKey: [SOVEREIGN_DEVICE_KEY] }),
    ])
}

export interface EnrollVars {
  recoveryCode: string
  passphrase?: string
  passkey?: PasskeyFactorInput
  /** Opt into the attested quorum with this threshold (2-of-3 by default). */
  quorumThreshold?: number
}

export function useEnrollSovereign() {
  const { user } = useAuth()
  const invalidate = useInvalidateSovereign()
  return useMutation(() => ({
    mutationFn: async (vars: EnrollVars): Promise<EnrollResult> => {
      const uid = user()?.uid
      if (!uid) throw new Error("not signed in")
      const status = vars.quorumThreshold ? await transport.status() : null
      const enclave = status?.enclave
      void requestPersistentStorage()
      return enrollSovereignVault({
        uid,
        transport,
        store: store(),
        platform: sovereignPlatform(),
        kgIds: [`user_memories_${uid}`],
        recoveryCode: vars.recoveryCode,
        passphrase: vars.passphrase,
        passkey: vars.passkey,
        quorum:
          vars.quorumThreshold && enclave?.available
            ? {
                threshold: vars.quorumThreshold,
                brokers: enclave.quorum.brokers,
                reportedMeasure: enclave.launchMeasure,
                pinnedMeasure: pinnedLaunchMeasure(),
              }
            : undefined,
      })
    },
    onSettled: () => invalidate(),
  }))
}

export function useRestoreSovereign() {
  const { user } = useAuth()
  const invalidate = useInvalidateSovereign()
  return useMutation(() => ({
    mutationFn: async (vars: { code: string }): Promise<RestoreResult> => {
      const uid = user()?.uid
      if (!uid) throw new Error("not signed in")
      void requestPersistentStorage()
      return restoreFromRecovery({
        uid,
        code: vars.code,
        transport,
        store: store(),
        platform: sovereignPlatform(),
        kgIds: [`user_memories_${uid}`],
      })
    },
    onSettled: () => invalidate(),
  }))
}

export function useRevokeSovereignDevice() {
  const { user } = useAuth()
  const invalidate = useInvalidateSovereign()
  return useMutation(() => ({
    mutationFn: async (vars: { deviceId: string }) => {
      const uid = user()?.uid
      if (!uid) throw new Error("not signed in")
      const status = await transport.status()
      const enclave = status.enclave
      return revokeDeviceAndRotate({
        uid,
        transport,
        store: store(),
        targetDeviceId: vars.deviceId,
        quorum:
          enclave?.mpcEnrolled && enclave.available
            ? {
                enrolled: true,
                threshold: enclave.quorum.threshold,
                brokers: enclave.quorum.brokers,
                reportedMeasure: enclave.launchMeasure,
                pinnedMeasure: pinnedLaunchMeasure(),
              }
            : undefined,
      })
    },
    onSettled: () => invalidate(),
  }))
}
