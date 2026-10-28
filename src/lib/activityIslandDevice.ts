import { createSignal } from "solid-js"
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
}

export type ActivityIslandPresentationMode =
  | "resolving"
  | "physical"
  | "software"

const [dynamicIslandCapability, setDynamicIslandCapability] = createSignal<
  boolean | undefined
>(undefined)

export function resolveActivityIslandPresentationMode(
  platform: DittoPlatform,
  capable: boolean | undefined
): ActivityIslandPresentationMode {
  if (platform !== "ios") return "software"
  if (capable === undefined) return "resolving"
  return capable ? "physical" : "software"
}

export function activityIslandPresentationMode(): ActivityIslandPresentationMode {
  return resolveActivityIslandPresentationMode(
    getPlatformString(),
    dynamicIslandCapability()
  )
}

export function setActivityIslandDynamicIslandCapability(
  capable: boolean
): void {
  // Hardware cannot change during a process. Do not let a transient bridge
  // failure downgrade a capability that native code already confirmed.
  if (dynamicIslandCapability() === true && !capable) return
  setDynamicIslandCapability(capable)
}

/** Test-only reset for the native capability resolver. */
export function resetActivityIslandPresentationForTests(
  capable?: boolean
): void {
  setDynamicIslandCapability(capable)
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
      }
    case "android":
      return {
        runtime: "native-android",
        isNative: true,
        safeAreaAware: true,
      }
    case "pwa":
      return {
        runtime: "pwa",
        isNative: false,
        safeAreaAware: true,
      }
    case "desktop":
    case "web":
      return {
        runtime: "web",
        isNative: false,
        safeAreaAware: false,
      }
  }
}

export function getActivityIslandDeviceContext(): ActivityIslandDeviceContext {
  return resolveActivityIslandDeviceContext(getPlatformString())
}
