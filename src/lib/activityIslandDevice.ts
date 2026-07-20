import type { DittoPlatform } from "@/lib/platform"
import { getPlatformString } from "@/lib/platform"

export type ActivityIslandRuntime =
  | "native-ios"
  | "native-android"
  | "pwa"
  | "web"

export interface ActivityIslandDeviceContext {
  runtime: ActivityIslandRuntime
  isNative: boolean
  safeAreaAware: boolean
  /**
   * The web layer cannot verify a physical Dynamic Island/camera cutout.
   * Keep this false until a native adapter provides an explicit capability.
   */
  hardwareReplica: false
}

export function resolveActivityIslandDeviceContext(
  platform: DittoPlatform
): ActivityIslandDeviceContext {
  switch (platform) {
    case "ios":
      return {
        runtime: "native-ios",
        isNative: true,
        safeAreaAware: true,
        hardwareReplica: false,
      }
    case "android":
      return {
        runtime: "native-android",
        isNative: true,
        safeAreaAware: true,
        hardwareReplica: false,
      }
    case "pwa":
      return {
        runtime: "pwa",
        isNative: false,
        safeAreaAware: true,
        hardwareReplica: false,
      }
    case "web":
      return {
        runtime: "web",
        isNative: false,
        safeAreaAware: false,
        hardwareReplica: false,
      }
  }
}

export function getActivityIslandDeviceContext(): ActivityIslandDeviceContext {
  return resolveActivityIslandDeviceContext(getPlatformString())
}
