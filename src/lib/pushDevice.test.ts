import { flush } from "solid-js"
import { beforeEach, expect, it, vi } from "vitest"
import { MUTED_PUSH_CATEGORIES_KEY } from "@/lib/deviceId"
import {
  mutedPushCategories,
  storeMutedPushCategories,
} from "@/lib/pushCategories"
import {
  forgetPushDevice,
  pushDeviceUID,
  registerPushDevice,
  setPushCategoryEnabled,
} from "./pushDevice"

const register = vi.hoisted(() => vi.fn())
vi.mock("@/api/nativeNotifications", () => ({
  registerNativeNotificationDevice: register,
}))

const device = { token: "token", platform: "ios", appVersion: "1" } as const
const muted = () => {
  flush()
  return mutedPushCategories()
}

beforeEach(() => {
  register.mockReset().mockResolvedValue(undefined)
  forgetPushDevice()
  storeMutedPushCategories([])
  flush()
})

it("sends and keeps a category switched off, then on again", async () => {
  await registerPushDevice("a", device)
  await setPushCategoryEnabled("a", "ditto_replies", false)
  expect(register).toHaveBeenLastCalledWith(expect.any(String), {
    ...device,
    mutedCategories: ["ditto_replies"],
  })
  expect(muted()).toEqual(["ditto_replies"])
  expect(localStorage.getItem(MUTED_PUSH_CATEGORIES_KEY)).toBe(
    '["ditto_replies"]'
  )

  // The next registration, such as after a restart, says the same.
  await registerPushDevice("a", device)
  expect(register.mock.lastCall?.[1].mutedCategories).toEqual(["ditto_replies"])

  await setPushCategoryEnabled("a", "ditto_replies", true)
  expect(register.mock.lastCall?.[1].mutedCategories).toEqual([])
  expect(muted()).toEqual([])
})

it("keeps the old choice when the server didn't get the new one", async () => {
  await registerPushDevice("a", device)
  register.mockRejectedValueOnce(new Error("offline"))
  await expect(
    setPushCategoryEnabled("a", "ditto_replies", false)
  ).rejects.toThrow("offline")
  expect(muted()).toEqual([])
})

it("never sends one account's registration for another", async () => {
  await registerPushDevice("a", device)
  register.mockClear()
  await expect(
    setPushCategoryEnabled("b", "ditto_replies", false)
  ).rejects.toThrow()
  forgetPushDevice()
  await expect(
    setPushCategoryEnabled("a", "ditto_replies", false)
  ).rejects.toThrow()
  expect(register).not.toHaveBeenCalled()
})

it("sends a token refresh after the switch that is being saved", async () => {
  await registerPushDevice("a", device)
  let saved!: () => void
  register.mockReturnValueOnce(
    new Promise<void>((resolve) => (saved = resolve))
  )
  const saving = setPushCategoryEnabled("a", "ditto_replies", false)
  const refresh = registerPushDevice("a", { ...device, token: "new" })
  await Promise.resolve()
  saved()
  await Promise.all([saving, refresh])
  expect(register.mock.lastCall?.[1]).toEqual({
    ...device,
    token: "new",
    mutedCategories: ["ditto_replies"],
  })
})

it("drops a registration that was still waiting when the account changed", async () => {
  let done!: () => void
  register.mockReturnValueOnce(new Promise<void>((resolve) => (done = resolve)))
  const first = registerPushDevice("a", device)
  const waiting = registerPushDevice("a", { ...device, token: "late" })
  await Promise.resolve()
  forgetPushDevice()
  const next = registerPushDevice("b", device)
  done()
  await Promise.all([first, waiting, next])
  expect(register).toHaveBeenCalledTimes(2)
  await setPushCategoryEnabled("b", "ditto_replies", false)
  expect(muted()).toEqual(["ditto_replies"])
})

it("says which account this device is registered for", async () => {
  register.mockRejectedValueOnce(new Error("offline"))
  await expect(registerPushDevice("a", device)).rejects.toThrow("offline")
  flush()
  expect(pushDeviceUID()).toBe("")
  await registerPushDevice("a", device)
  flush()
  expect(pushDeviceUID()).toBe("a")
  forgetPushDevice()
  flush()
  expect(pushDeviceUID()).toBe("")
})

it("keeps both of two choices made at once", async () => {
  await registerPushDevice("a", device)
  await Promise.all([
    setPushCategoryEnabled("a", "ditto_replies", false),
    setPushCategoryEnabled("a", "ditto_problems", false),
  ])
  expect([...muted()].sort()).toEqual(["ditto_problems", "ditto_replies"])
})
