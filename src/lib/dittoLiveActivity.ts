import { type PluginListenerHandle, registerPlugin } from "@capacitor/core"
import type { AgentJobStatus } from "@/api/agentJobs"
import { isNativeIOSPlatform } from "@/lib/platform"

export type DittoDisplayCutout = "dynamic-island" | "notch" | "none" | "unknown"

export interface DittoSafeAreaInsets {
  top: number
  right: number
  bottom: number
  left: number
}

export interface DittoLiveActivityCapabilities {
  supported: boolean
  enabled: boolean
  dynamicIslandCapable: boolean
  dynamicIslandDetection: "device-model" | "simulator-model" | "unknown"
  displayCutout: DittoDisplayCutout
  displayCutoutDetection:
    | "safe-area"
    | "device-model"
    | "simulator-model"
    | "unknown"
  safeAreaInsets?: DittoSafeAreaInsets
  pushToStartToken?: string
  environment: "development" | "production"
}

export interface DittoLiveActivityJob {
  jobID: string
  userID: string
  kgID: string
  title: string
  detail: string
  status: AgentJobStatus
}

export interface DittoLiveActivityTokenEvent {
  token: string
  tokenKind: "push-to-start" | "activity-update"
  activityID?: string
  jobID?: string
  environment: "development" | "production"
}

interface DittoLiveActivityPlugin {
  getCapabilities(): Promise<DittoLiveActivityCapabilities>
  upsertJob(options: DittoLiveActivityJob): Promise<{ activityID?: string }>
  endJob(options: DittoLiveActivityJob): Promise<void>
  endAll(): Promise<void>
  addListener(
    eventName: "liveActivityToken",
    listener: (event: DittoLiveActivityTokenEvent) => void
  ): Promise<PluginListenerHandle>
}

const NativeLiveActivity =
  registerPlugin<DittoLiveActivityPlugin>("DittoLiveActivity")

export const UNAVAILABLE_LIVE_ACTIVITY_CAPABILITIES: DittoLiveActivityCapabilities =
  {
    supported: false,
    enabled: false,
    dynamicIslandCapable: false,
    dynamicIslandDetection: "unknown",
    displayCutout: "unknown",
    displayCutoutDetection: "unknown",
    environment: import.meta.env.DEV ? "development" : "production",
  }

function normalizeDisplayCutout(
  value: unknown,
  dynamicIslandCapable: boolean
): DittoDisplayCutout {
  if (value === "dynamic-island" || value === "notch" || value === "none") {
    return value
  }
  return dynamicIslandCapable ? "dynamic-island" : "unknown"
}

export async function getDittoLiveActivityCapabilities(): Promise<DittoLiveActivityCapabilities> {
  if (!isNativeIOSPlatform()) return UNAVAILABLE_LIVE_ACTIVITY_CAPABILITIES
  try {
    const capabilities = await NativeLiveActivity.getCapabilities()
    const detection = capabilities.dynamicIslandDetection
    const cutoutDetection = capabilities.displayCutoutDetection
    const dynamicIslandCapable = capabilities.dynamicIslandCapable === true
    return {
      ...capabilities,
      dynamicIslandCapable,
      dynamicIslandDetection:
        detection === "device-model" || detection === "simulator-model"
          ? detection
          : "unknown",
      displayCutout: normalizeDisplayCutout(
        capabilities.displayCutout,
        dynamicIslandCapable
      ),
      displayCutoutDetection:
        cutoutDetection === "safe-area" ||
        cutoutDetection === "device-model" ||
        cutoutDetection === "simulator-model"
          ? cutoutDetection
          : "unknown",
    }
  } catch (error) {
    console.warn(
      "[live-activity] Unable to read ActivityKit capabilities",
      error
    )
    return UNAVAILABLE_LIVE_ACTIVITY_CAPABILITIES
  }
}

export async function upsertDittoJobLiveActivity(
  job: DittoLiveActivityJob
): Promise<void> {
  if (!isNativeIOSPlatform()) return
  try {
    await NativeLiveActivity.upsertJob(job)
  } catch (error) {
    console.warn("[live-activity] Unable to update job activity", error)
  }
}

export async function endDittoJobLiveActivity(
  job: DittoLiveActivityJob
): Promise<void> {
  if (!isNativeIOSPlatform()) return
  try {
    await NativeLiveActivity.endJob(job)
  } catch (error) {
    console.warn("[live-activity] Unable to end job activity", error)
  }
}

export async function endAllDittoLiveActivities(): Promise<void> {
  if (!isNativeIOSPlatform()) return
  try {
    await NativeLiveActivity.endAll()
  } catch (error) {
    console.warn("[live-activity] Unable to end activities", error)
  }
}

export async function listenForDittoLiveActivityTokens(
  listener: (event: DittoLiveActivityTokenEvent) => void
): Promise<PluginListenerHandle | undefined> {
  if (!isNativeIOSPlatform()) return undefined
  try {
    return await NativeLiveActivity.addListener("liveActivityToken", listener)
  } catch (error) {
    console.warn("[live-activity] Unable to observe push tokens", error)
    return undefined
  }
}
