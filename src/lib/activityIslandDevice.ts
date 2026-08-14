import { createSignal } from "solid-js"
import type { DittoDisplayCutout } from "@/lib/dittoLiveActivity"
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
  | "notch"
  | "software"

const [displayCutout, setDisplayCutout] = createSignal<
  DittoDisplayCutout | undefined
>(undefined)

export function resolveActivityIslandPresentationMode(
  platform: DittoPlatform,
  cutout: DittoDisplayCutout | undefined
): ActivityIslandPresentationMode {
  if (platform !== "ios") return "software"
  if (cutout === undefined) return "resolving"
  if (cutout === "dynamic-island") return "physical"
  if (cutout === "notch") return "notch"
  return "software"
}

export function activityIslandPresentationMode(): ActivityIslandPresentationMode {
  return resolveActivityIslandPresentationMode(
    getPlatformString(),
    displayCutout()
  )
}

export function setActivityIslandDisplayCutout(
  cutout: DittoDisplayCutout
): void {
  // Hardware cannot change during a process. Do not let a transient bridge
  // failure downgrade a capability that native code already confirmed.
  const currentCutout = displayCutout()
  if (
    (currentCutout === "dynamic-island" || currentCutout === "notch") &&
    cutout === "unknown"
  ) {
    return
  }
  setDisplayCutout(cutout)
}

/** Test-only reset for the native capability resolver. */
export function resetActivityIslandPresentationForTests(
  cutout?: DittoDisplayCutout
): void {
  setDisplayCutout(cutout)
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
