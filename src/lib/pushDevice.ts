import { createSignal, untrack } from "solid-js"
import {
  type NativeNotificationDeviceRegistration,
  registerNativeNotificationDevice,
} from "@/api/nativeNotifications"
import { getDeviceID } from "@/lib/deviceId"
import {
  mutedPushCategories,
  type PushCategoryID,
  storeMutedPushCategories,
} from "@/lib/pushCategories"

type DeviceRegistration = Omit<
  NativeNotificationDeviceRegistration,
  "mutedCategories"
>

/** What the server last accepted for this device, and for which account. */
let registered: { uid: string; device: DeviceRegistration } | undefined
let version = 0
const [registeredUID, setRegisteredUID] = createSignal("", {
  ownedWrite: true,
})

/** The account this device gets alerts for, once the server has accepted it. */
export { registeredUID as pushDeviceUID }

let last: Promise<unknown> = Promise.resolve()

/**
 * Each request replaces everything the server knows about this device, so a
 * token refresh must not overtake a switch and bring the old choice back.
 */
function inOrder<T>(run: () => Promise<T>): Promise<T> {
  const next = last.then(run, run)
  last = next.catch(() => undefined)
  return next
}

/** Register this device for push, with the alerts switched off on it. */
export function registerPushDevice(
  uid: string,
  device: DeviceRegistration
): Promise<void> {
  const asOf = version
  return inOrder(async () => {
    if (asOf !== version) return
    await registerNativeNotificationDevice(getDeviceID(), {
      ...device,
      mutedCategories: [...untrack(mutedPushCategories)],
    })
    if (asOf !== version) return
    registered = { uid, device }
    setRegisteredUID(uid)
  })
}

/** The account changed or lost permission: its registration no longer counts. */
export function forgetPushDevice(): void {
  version += 1
  registered = undefined
  setRegisteredUID("")
}

/**
 * Switch one category of alerts on or off on this device. The server decides
 * what to send, so the choice is kept only once the server has it.
 */
export function setPushCategoryEnabled(
  uid: string,
  id: PushCategoryID,
  enabled: boolean
): Promise<void> {
  return inOrder(async () => {
    const current = registered
    if (!current || current.uid !== uid) {
      throw new Error("This device is not registered for notifications")
    }
    const muted = untrack(mutedPushCategories).filter((other) => other !== id)
    if (!enabled) muted.push(id)
    await registerNativeNotificationDevice(getDeviceID(), {
      ...current.device,
      mutedCategories: muted,
    })
    storeMutedPushCategories(muted)
  })
}
