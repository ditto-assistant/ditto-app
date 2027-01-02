import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const NativeNotificationWriteResponseSchema = z
  .object({ ok: z.boolean().optional() })
  .passthrough()

export interface NativeNotificationDeviceRegistration {
  token: string
  platform: "ios" | "android" | "web"
  appVersion: string
  /** Android only: the app has created a channel for every alert category. */
  supportsCategories?: boolean
  /** Alert categories switched off on this device. */
  mutedCategories: string[]
}

export interface LiveActivityTokenRegistration {
  token: string
  tokenKind: "push-to-start" | "activity-update"
  activityID?: string
  jobID?: string
  environment: "development" | "production"
}

export function registerNativeNotificationDevice(
  deviceID: string,
  registration: NativeNotificationDeviceRegistration
) {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/notifications/devices/${encodeURIComponent(deviceID)}`,
    NativeNotificationWriteResponseSchema,
    { method: "PUT", body: registration }
  )
}

export function unregisterNativeNotificationDevice(deviceID: string) {
  return fetchDittoAPIOrThrow(
    () => `/api/v5/notifications/devices/${encodeURIComponent(deviceID)}`,
    NativeNotificationWriteResponseSchema,
    { method: "DELETE" }
  )
}

export function registerLiveActivityToken(
  deviceID: string,
  registration: LiveActivityTokenRegistration
) {
  return fetchDittoAPIOrThrow(
    () =>
      `/api/v5/notifications/devices/${encodeURIComponent(deviceID)}/live-activity-tokens`,
    NativeNotificationWriteResponseSchema,
    { method: "PUT", body: registration }
  )
}
