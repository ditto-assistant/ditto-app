import { createSignal, flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { TranslationProvider } from "solid-translate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NotificationPreferencesSchema } from "@/api/notifications"
import { PUSH_CATEGORIES, storeMutedPushCategories } from "@/lib/pushCategories"
import { toast } from "@/lib/toast"
import NotificationsTabContent from "./NotificationsTabContent"
import {
  normalizeNotificationPreferences,
  NOTIFICATION_KINDS,
  resolveNotificationPreference,
} from "@/hooks/useNotificationInbox"

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  query: {} as object,
  pending: () => false as boolean,
  platform: "web",
  pwa: false,
  physical: false,
  permission: (): string => "prompt",
  storedPreferences: {} as Record<string, boolean>,
  setCategory: vi.fn(),
  registeredUID: (): string => "qa",
  openCategories: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "qa" }) }),
}))
vi.mock("@/lib/pushDevice", () => ({
  setPushCategoryEnabled: mocks.setCategory,
  pushDeviceUID: () => mocks.registeredUID(),
}))
vi.mock("@/lib/nativeAppSettings", () => ({
  openAndroidNotificationSettings: mocks.openCategories,
  openNativeAppSettings: vi.fn(),
}))
vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.platform !== "web",
  isNativeIOSPlatform: () => mocks.platform === "ios",
  isNativeAndroidPlatform: () => mocks.platform === "android",
}))
vi.mock("@/lib/webPush", () => ({ isWebPushSupported: () => mocks.pwa }))
vi.mock("@/lib/activityIslandDevice", () => ({
  activityIslandPresentationMode: () =>
    mocks.physical ? "physical" : "software",
}))
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => true }))
vi.mock("@/hooks/useNotificationInbox", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/hooks/useNotificationInbox")>()
  return {
    ...actual,
    useNotificationPreferences: () => {
      const normalized = () =>
        actual.normalizeNotificationPreferences(mocks.storedPreferences)
      return {
        query: mocks.query,
        preferences: normalized,
        isEnabled: (kind: string) =>
          actual.resolveNotificationPreference(normalized(), kind),
        update: {
          mutate: mocks.update,
          get isPending() {
            return mocks.pending()
          },
        },
      }
    },
  }
})
vi.mock("@/components/NativeNotificationsController", () => ({
  nativeNotificationPermission: () => mocks.permission(),
  dittoLiveActivityCapabilities: () => ({ supported: true, enabled: true }),
  refreshDittoLiveActivityCapabilities: vi.fn(),
  refreshNativeNotificationPermission: vi.fn(),
  requestNativeNotificationPermission: vi.fn(),
}))

beforeEach(() => {
  mocks.query = {}
  mocks.pending = () => false
  mocks.storedPreferences = {}
  mocks.platform = "web"
  mocks.pwa = false
  mocks.physical = false
  mocks.permission = () => "prompt"
  mocks.update.mockClear()
})
afterEach(cleanup)

describe("native notification setting visibility", () => {
  it.each([
    ["web", false, false],
    ["android", false, false],
    ["ios", false, true],
    ["ios", true, true],
  ] as const)(
    "%s physical=%s shows appropriate controls",
    (platform, physical, live) => {
      mocks.platform = platform
      mocks.physical = physical
      render(() => (
        <TranslationProvider translations={{}}>
          <NotificationsTabContent />
        </TranslationProvider>
      ))
      expect(screen.queryByText("Device connection")).not.toBeInTheDocument()
      expect(!!screen.queryByText("Live Activities")).toBe(live)
      expect(screen.queryByText("Liquid in-app alerts")).not.toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Preview liquid alert" })
      ).not.toBeInTheDocument()
      fireEvent.click(
        screen.getByRole("button", { name: "Preview notification" })
      )
      flush()
      expect(toast.info).toHaveBeenCalledWith(
        "Notifications appear here",
        expect.objectContaining({ id: "notification-preview" })
      )
    }
  )
})

it("updates the permission status and recovery action when access is revoked and restored", () => {
  const [permission, setPermission] = createSignal("granted")
  mocks.permission = permission
  mocks.platform = "ios"
  render(() => (
    <TranslationProvider translations={{}}>
      <NotificationsTabContent />
    </TranslationProvider>
  ))
  expect(screen.getByRole("button", { name: "Allowed" })).toBeInTheDocument()
  expect(screen.queryByText(/This .* is connected/)).not.toBeInTheDocument()
  setPermission("denied")
  flush()
  expect(screen.getByText("Blocked in iPhone settings")).toBeInTheDocument()
  expect(
    screen.getByRole("button", { name: "Open Settings" })
  ).toBeInTheDocument()
  setPermission("granted")
  flush()
  expect(
    screen.queryByRole("button", { name: "Open Settings" })
  ).not.toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Allowed" })).toBeInTheDocument()
})

it("renders every active notification kind once, omits App updates, and writes only the chosen kind", () => {
  mocks.platform = "web"
  mocks.update.mockClear()
  render(() => (
    <TranslationProvider translations={{}}>
      <NotificationsTabContent />
    </TranslationProvider>
  ))
  expect(NOTIFICATION_KINDS).toHaveLength(21)
  expect(
    NOTIFICATION_KINDS.some((entry) => (entry.kind as string) === "app_updates")
  ).toBe(false)
  expect(screen.queryByText("Updates")).not.toBeInTheDocument()
  expect(
    screen.queryByRole("switch", { name: "App updates" })
  ).not.toBeInTheDocument()
  expect(
    NOTIFICATION_KINDS.some(
      (entry) => entry.kind === "connector_reconnect_required"
    )
  ).toBe(true)
  for (const item of NOTIFICATION_KINDS) {
    const switches = screen.getAllByRole("switch", {
      name: item.label,
    })
    expect(switches).toHaveLength(1)
    const expectedNext =
      "defaultEnabled" in item && item.defaultEnabled === false
    fireEvent.click(switches[0])
    flush()
    expect(mocks.update).toHaveBeenLastCalledWith({ [item.kind]: expectedNext })
  }
  expect(mocks.update).toHaveBeenCalledTimes(NOTIFICATION_KINDS.length)
})

it("safely ignores a legacy stored app_updates preference without breaking parsing or settings", () => {
  const parsed = NotificationPreferencesSchema.parse({
    preferences: {
      app_updates: true,
      turn_completed: false,
      workflow_needs_you_in_chat: true,
    },
  })
  expect(normalizeNotificationPreferences(parsed.preferences)).toEqual({
    turn_completed: false,
    workflow_needs_you_in_chat: true,
  })
  expect(resolveNotificationPreference(parsed.preferences, "app_updates")).toBe(
    false
  )

  mocks.storedPreferences = parsed.preferences
  render(() => (
    <TranslationProvider translations={{}}>
      <NotificationsTabContent />
    </TranslationProvider>
  ))

  expect(screen.queryByText("Updates")).not.toBeInTheDocument()
  expect(
    screen.queryByRole("switch", { name: "App updates" })
  ).not.toBeInTheDocument()
  expect(screen.getByRole("switch", { name: "Replies" })).toHaveAttribute(
    "aria-checked",
    "false"
  )
  expect(
    screen.getByRole("switch", { name: "Workflow questions in chats" })
  ).toHaveAttribute("aria-checked", "true")
  expect(
    screen.getByRole("switch", { name: "Friend requests" })
  ).toHaveAttribute("aria-checked", "true")
})

it("offers device notifications in an installed web app and explains a block", () => {
  const [permission, setPermission] = createSignal("prompt")
  mocks.permission = permission
  mocks.platform = "web"
  mocks.pwa = true
  render(() => (
    <TranslationProvider translations={{}}>
      <NotificationsTabContent />
    </TranslationProvider>
  ))
  expect(screen.getByText("Device notifications")).toBeInTheDocument()
  expect(
    screen.getByText("Control alerts delivered to this installed app.")
  ).toBeInTheDocument()
  expect(screen.getByRole("button", { name: "Enable" })).toBeInTheDocument()
  setPermission("denied")
  flush()
  expect(
    screen.getByText(
      "Blocked. Allow notifications for Ditto in your browser or system settings."
    )
  ).toBeInTheDocument()
  // A web app cannot open its own settings, so there is no dead button.
  expect(
    screen.queryByRole("button", { name: "Open Settings" })
  ).not.toBeInTheDocument()
  mocks.pwa = false
})

// DITTO-2251: opt-in preferences (chat workflow questions) must read as off
// until turned on, while per-kind mutes default to on and retired keys read off.
it("reads opt-in preferences as off until they are turned on", () => {
  expect(resolveNotificationPreference({}, "workflow_needs_you_in_chat")).toBe(
    false
  )
  expect(
    resolveNotificationPreference(
      { workflow_needs_you_in_chat: true },
      "workflow_needs_you_in_chat"
    )
  ).toBe(true)
  expect(resolveNotificationPreference({}, "app_updates")).toBe(false)
  expect(
    resolveNotificationPreference({ app_updates: true }, "app_updates")
  ).toBe(false)
  expect(resolveNotificationPreference({}, "workflow_needs_you")).toBe(true)
  expect(resolveNotificationPreference({}, "turn_completed")).toBe(true)
  expect(
    resolveNotificationPreference({ turn_completed: false }, "turn_completed")
  ).toBe(false)
  const optIns = NOTIFICATION_KINDS.filter(
    (item) => "defaultEnabled" in item && item.defaultEnabled === false
  ).map((item) => item.kind)
  expect(optIns).toEqual(["workflow_needs_you_in_chat"])
})

it("offers separate in-app and email switches for paused workflows, both on by default", () => {
  render(() => (
    <TranslationProvider translations={{}}>
      <NotificationsTabContent />
    </TranslationProvider>
  ))
  const inApp = screen.getByRole("switch", { name: "Workflows paused" })
  const email = screen.getByRole("switch", {
    name: "Workflows paused, by email",
  })
  expect(inApp).toBeChecked()
  expect(email).toBeChecked()
  fireEvent.click(email)
  flush()
  expect(mocks.update).toHaveBeenCalledWith({ workflow_paused_email: false })
})

it.each(["dropped", "moved", "unmounted"])(
  "restores notification switch focus after saving only when dropped (%s)",
  async (scenario) => {
    const [pending, setPending] = createSignal(false)
    mocks.pending = pending
    const view = render(() => (
      <TranslationProvider translations={{}}>
        <NotificationsTabContent />
      </TranslationProvider>
    ))
    const replies = screen.getByRole("switch", { name: "Replies" })
    const preview = screen.getByRole("button", { name: "Preview notification" })
    replies.focus()
    fireEvent.click(replies)
    flush()
    expect(mocks.update).toHaveBeenCalledWith({ turn_completed: false })
    // Model the browser blur before jsdom makes the input non-focusable.
    replies.blur()
    setPending(true)
    flush()
    expect(replies).toBeDisabled()
    if (scenario === "moved") preview.focus()
    if (scenario === "unmounted") view.unmount()
    setPending(false)
    flush()
    await new Promise(requestAnimationFrame)
    if (scenario === "dropped") expect(replies).toHaveFocus()
    else if (scenario === "moved") expect(preview).toHaveFocus()
    else expect(document.body).toHaveFocus()
  }
)

it.each(["error", "success", "cached", "moved", "unmounted"])(
  "keeps keyboard context through a preferences retry (%s)",
  async (scenario) => {
    const [state, setState] = createSignal("error")
    mocks.query = {
      get isError() {
        return state() === "error" || state() === "refetching"
      },
      get isPending() {
        return scenario !== "cached" && state() === "pending"
      },
      get isRefetching() {
        return state() === "refetching"
      },
      refetch: () => setState(scenario === "cached" ? "refetching" : "pending"),
    }
    const view = render(() => (
      <TranslationProvider translations={{}}>
        <NotificationsTabContent />
      </TranslationProvider>
    ))
    const retry = () => screen.getByRole("button", { name: "Try again" })
    const preview = screen.getByRole("button", { name: "Preview notification" })
    retry().focus()
    fireEvent.click(retry())
    flush()
    if (scenario === "moved") preview.focus()
    if (scenario === "unmounted") view.unmount()
    setState(scenario === "error" ? "error" : "success")
    flush()
    await new Promise(requestAnimationFrame)
    if (scenario === "error") {
      expect(retry()).toHaveFocus()
      expect(fireEvent.keyDown(retry(), { key: "Enter", repeat: true })).toBe(
        false
      )
    } else if (scenario === "success" || scenario === "cached") {
      expect(screen.getByRole("switch", { name: "Replies" })).toHaveFocus()
    } else if (scenario === "moved") expect(preview).toHaveFocus()
    else expect(document.body).toHaveFocus()
  }
)

it("announces loading preferences as a status", () => {
  mocks.query = { isPending: true }
  render(() => (
    <TranslationProvider translations={{}}>
      <NotificationsTabContent />
    </TranslationProvider>
  ))
  expect(screen.getByRole("status")).toHaveTextContent(
    "Loading your preferences…"
  )
})

const renderTab = () =>
  render(() => (
    <TranslationProvider translations={{}}>
      <NotificationsTabContent />
    </TranslationProvider>
  ))

describe("alert categories", () => {
  beforeEach(() => {
    mocks.permission = () => "granted"
    mocks.setCategory.mockReset().mockResolvedValue(undefined)
    mocks.openCategories.mockReset()
    mocks.registeredUID = () => "qa"
    storeMutedPushCategories([])
    flush()
  })

  it.each([
    ["ios", false],
    ["web", true],
  ])("has a switch for each one on %s", async (platform, pwa) => {
    mocks.platform = platform
    mocks.pwa = pwa
    renderTab()
    for (const { id, label } of PUSH_CATEGORIES) {
      const control = screen.getByRole("switch", {
        name: `${label} on this device`,
      })
      expect(control).toBeChecked()
      fireEvent.click(control)
      flush()
      expect(mocks.setCategory).toHaveBeenLastCalledWith("qa", id, false)
      await Promise.resolve()
      await Promise.resolve()
      flush()
    }
    expect(mocks.setCategory).toHaveBeenCalledTimes(PUSH_CATEGORIES.length)
    storeMutedPushCategories(["ditto_replies"])
    flush()
    const replies = screen.getByRole("switch", {
      name: "Replies on this device",
    })
    expect(replies).not.toBeChecked()
  })

  it("says so when a choice was not saved", async () => {
    mocks.platform = "ios"
    mocks.setCategory.mockRejectedValue(new Error("offline"))
    renderTab()
    const replies = screen.getByRole("switch", {
      name: "Replies on this device",
    })
    fireEvent.click(replies)
    expect(
      await screen.findByText("Couldn't save that notification choice")
    ).toBeInTheDocument()
    expect(replies).toBeChecked()
  })

  it("saves a second choice made while the first is still being saved", async () => {
    mocks.platform = "ios"
    let saved!: () => void
    mocks.setCategory.mockReturnValueOnce(
      new Promise<void>((resolve) => (saved = resolve))
    )
    renderTab()
    for (const name of ["Replies on this device", "Problems on this device"]) {
      fireEvent.click(screen.getByRole("switch", { name }))
      flush()
    }
    expect(mocks.setCategory.mock.calls).toEqual([
      ["qa", "ditto_replies", false],
      ["qa", "ditto_problems", false],
    ])
    saved()
  })

  it("waits until the server knows this device for this account", () => {
    mocks.platform = "ios"
    const [uid, setUID] = createSignal("")
    mocks.registeredUID = uid
    renderTab()
    expect(screen.queryByText("Alerts on this device")).not.toBeInTheDocument()
    setUID("someone-else")
    flush()
    expect(screen.queryByText("Alerts on this device")).not.toBeInTheDocument()
    setUID("qa")
    flush()
    expect(screen.getByText("Alerts on this device")).toBeInTheDocument()
  })

  it("sends Android to its own settings instead", () => {
    mocks.platform = "android"
    renderTab()
    expect(
      screen.queryByRole("switch", { name: "Replies on this device" })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Open Settings" }))
    expect(mocks.openCategories).toHaveBeenCalled()
  })

  it("waits for permission", () => {
    mocks.platform = "ios"
    mocks.permission = () => "prompt"
    renderTab()
    expect(screen.queryByText("Alerts on this device")).not.toBeInTheDocument()
  })
})
