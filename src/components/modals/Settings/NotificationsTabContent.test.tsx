import { cleanup, render, screen } from "@solidjs/testing-library"
import { TranslationProvider } from "solid-translate"
import { afterEach, describe, expect, it, vi } from "vitest"
import NotificationsTabContent from "./NotificationsTabContent"
const mocks = vi.hoisted(() => ({ platform: "web", physical: false }))
vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.platform !== "web",
  isNativeIOSPlatform: () => mocks.platform === "ios",
  isNativeAndroidPlatform: () => mocks.platform === "android",
}))
vi.mock("@/lib/activityIslandDevice", () => ({
  activityIslandPresentationMode: () =>
    mocks.physical ? "physical" : "software",
}))
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => true }))
vi.mock("@/hooks/useNotificationInbox", () => ({
  NOTIFICATION_KINDS: [],
  useNotificationPreferences: () => ({
    query: {},
    isEnabled: () => true,
    update: {},
  }),
}))
vi.mock("@/components/NativeNotificationsController", () => ({
  nativeNotificationPermission: () => "prompt",
  nativeNotificationRegistrationState: () => "idle",
  dittoLiveActivityCapabilities: () => ({ supported: true, enabled: true }),
  refreshDittoLiveActivityCapabilities: vi.fn(),
  refreshNativeNotificationPermission: vi.fn(),
  requestNativeNotificationPermission: vi.fn(),
}))
afterEach(cleanup)
describe("native notification setting visibility", () => {
  it.each([
    ["web", false, false, false],
    ["android", false, false, false],
    ["ios", false, true, false],
    ["ios", true, true, true],
  ] as const)(
    "%s physical=%s shows appropriate controls",
    (platform, physical, live, liquid) => {
      mocks.platform = platform
      mocks.physical = physical
      render(() => (
        <TranslationProvider translations={{}}>
          <NotificationsTabContent />
        </TranslationProvider>
      ))
      expect(!!screen.queryByText("Live Activities")).toBe(live)
      expect(!!screen.queryByText("Liquid in-app alerts")).toBe(liquid)
      expect(
        !!screen.queryByRole("button", { name: "Preview liquid alert" })
      ).toBe(liquid)
    }
  )
})
