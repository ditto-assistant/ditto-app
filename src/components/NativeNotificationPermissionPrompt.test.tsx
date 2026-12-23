import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { TranslationProvider } from "solid-translate"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import NativeNotificationPermissionPrompt, {
  resetNativeNotificationPromptForTests,
} from "./NativeNotificationPermissionPrompt"

const mocks = vi.hoisted(() => ({
  native: true,
  pwa: false,
  active: true,
  listener: undefined as undefined | ((state: { isActive: boolean }) => void),
  remove: vi.fn(),
  check: vi.fn(),
  request: vi.fn(),
  settings: vi.fn(),
}))
vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.native,
  getPlatformInfo: () => ({ isPWA: mocks.pwa }),
}))
vi.mock("@capacitor/app", () => ({
  App: {
    getState: async () => ({ isActive: mocks.active }),
    addListener: async (_: string, listener: typeof mocks.listener) => {
      mocks.listener = listener
      return { remove: mocks.remove }
    },
  },
}))
vi.mock("@capacitor-firebase/messaging", () => ({
  FirebaseMessaging: {
    checkPermissions: mocks.check,
    requestPermissions: mocks.request,
  },
}))
vi.mock("@/lib/nativeAppSettings", () => ({
  openNativeAppSettings: mocks.settings,
}))

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  resetNativeNotificationPromptForTests()
  mocks.native = true
  mocks.pwa = false
  mocks.active = true
  mocks.listener = undefined
  mocks.check.mockResolvedValue({ receive: "prompt" })
  mocks.request.mockResolvedValue({ receive: "granted" })
  mocks.settings.mockResolvedValue(true)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const mount = (enabled = () => true) =>
  render(() => (
    <TranslationProvider translations={{}}>
      <NativeNotificationPermissionPrompt enabled={enabled()} />
    </TranslationProvider>
  ))
const dialog = () => screen.queryByRole("dialog")
const prompt = () =>
  screen.findByRole("button", { name: "Allow notifications" })
async function returnToForeground() {
  const checks = mocks.check.mock.calls.length
  mocks.listener!({ isActive: false })
  mocks.listener!({ isActive: true })
  await waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(checks + 1))
  await Promise.resolve()
}

describe("native notification permission prompt", () => {
  it.each(["prompt", "prompt-with-rationale"])(
    "offers all three choices for %s without requesting OS permission",
    async (receive) => {
      mocks.check.mockResolvedValue({ receive })
      mount()
      await prompt()
      expect(
        screen.getByRole("button", { name: "Not now" })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Don't ask again" })
      ).toBeInTheDocument()
      expect(mocks.request).not.toHaveBeenCalled()
    }
  )
  it("does nothing in a browser", async () => {
    mocks.native = false
    mount()
    expect(dialog()).toBeNull()
    expect(mocks.check).not.toHaveBeenCalled()
  })
  it("asks in an installed web app and requests browser permission on Allow", async () => {
    mocks.native = false
    mocks.pwa = true
    const requestPermission = vi.fn(async () => "granted")
    vi.stubGlobal("Notification", { permission: "default", requestPermission })
    vi.stubGlobal("PushManager", function PushManager() {})
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: new EventTarget(),
    })
    mount()
    fireEvent.click(await prompt())
    await waitFor(() => expect(dialog()).toBeNull())
    expect(requestPermission).toHaveBeenCalledTimes(1)
    expect(mocks.check).not.toHaveBeenCalled()
    expect(mocks.request).not.toHaveBeenCalled()
  })
  it("does not ask when already granted", async () => {
    mocks.check.mockResolvedValue({ receive: "granted" })
    mount()
    await waitFor(() => expect(mocks.check).toHaveBeenCalled())
    expect(dialog()).toBeNull()
  })
  it("waits for sign-in", async () => {
    const [enabled, setEnabled] = createSignal(false)
    mount(enabled)
    await waitFor(() => expect(mocks.check).toHaveBeenCalled())
    expect(dialog()).toBeNull()
    setEnabled(true)
    await prompt()
  })
  it("ignores temporary inactivity and backgrounding after Not now", async () => {
    mount()
    await prompt()
    fireEvent.click(screen.getByRole("button", { name: "Not now" }))
    await waitFor(() => expect(dialog()).toBeNull())
    await returnToForeground()
    expect(dialog()).toBeNull()
    await returnToForeground()
    expect(dialog()).toBeNull()
    expect(mocks.request).not.toHaveBeenCalled()
  })
  it("keeps Not now through shell remounts until a cold launch", async () => {
    const view = mount()
    await prompt()
    fireEvent.click(screen.getByRole("button", { name: "Not now" }))
    await waitFor(() => expect(dialog()).toBeNull())
    view.unmount()
    mocks.check.mockClear()
    const remounted = mount()
    await waitFor(() => expect(mocks.check).toHaveBeenCalled())
    expect(dialog()).toBeNull()
    await returnToForeground()
    expect(dialog()).toBeNull()
    remounted.unmount()
    resetNativeNotificationPromptForTests()
    mount()
    await prompt()
  })
  it("persists Don't ask again across cold launches and foreground transitions", async () => {
    const view = mount()
    await prompt()
    fireEvent.click(screen.getByRole("button", { name: "Don't ask again" }))
    await waitFor(() => expect(dialog()).toBeNull())
    view.unmount()
    resetNativeNotificationPromptForTests()
    mocks.check.mockClear()
    mount()
    await waitFor(() => expect(mocks.check).toHaveBeenCalled())
    await returnToForeground()
    expect(dialog()).toBeNull()
    expect(mocks.request).not.toHaveBeenCalled()
  })
  it("requests OS permission only after Allow notifications", async () => {
    mount()
    fireEvent.click(await prompt())
    await waitFor(() => expect(dialog()).toBeNull())
    expect(mocks.request).toHaveBeenCalledOnce()
    expect(mocks.settings).not.toHaveBeenCalled()
  })
  it("does not escalate an OS denial on return, later activity, or a cold launch", async () => {
    let resolve!: (value: { receive: string }) => void
    mocks.request.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    const view = mount()
    fireEvent.click(await prompt())
    flush()
    for (const name of ["Allowing…", "Not now", "Don't ask again"]) {
      expect(screen.getByRole("button", { name })).toBeDisabled()
    }
    mocks.check.mockResolvedValue({ receive: "denied" })
    await returnToForeground()
    resolve({ receive: "denied" })
    await waitFor(() => expect(dialog()).toBeNull())
    expect(mocks.request).toHaveBeenCalledOnce()
    await returnToForeground()
    expect(dialog()).toBeNull()
    view.unmount()
    resetNativeNotificationPromptForTests()
    mocks.check.mockClear()
    mount()
    await waitFor(() => expect(mocks.check).toHaveBeenCalled())
    expect(dialog()).toBeNull()
    expect(mocks.settings).not.toHaveBeenCalled()
  })
  it("leaves denied permission recovery to Notification Settings", async () => {
    mocks.check.mockResolvedValue({ receive: "denied" })
    mount()
    await waitFor(() => expect(mocks.check).toHaveBeenCalled())
    expect(dialog()).toBeNull()
    await returnToForeground()
    expect(dialog()).toBeNull()
    expect(mocks.request).not.toHaveBeenCalled()
    expect(mocks.settings).not.toHaveBeenCalled()
  })
  it("refreshes external permission changes on return", async () => {
    mount()
    await prompt()
    mocks.check.mockResolvedValue({ receive: "granted" })
    await returnToForeground()
    await waitFor(() => expect(dialog()).toBeNull())
  })
  it("closes when disabled without prompting again on re-enable", async () => {
    const [enabled, setEnabled] = createSignal(true)
    mount(enabled)
    await prompt()
    setEnabled(false)
    await waitFor(() => expect(dialog()).toBeNull())
    setEnabled(true)
    await returnToForeground()
    expect(dialog()).toBeNull()
  })
  it("dismisses after Android declines with a requestable rationale status", async () => {
    mocks.request.mockResolvedValue({ receive: "prompt-with-rationale" })
    mount()
    fireEvent.click(await prompt())
    await waitFor(() => expect(dialog()).toBeNull())
    mocks.check.mockResolvedValue({ receive: "prompt-with-rationale" })
    await returnToForeground()
    expect(dialog()).toBeNull()
    expect(mocks.request).toHaveBeenCalledOnce()
    expect(mocks.settings).not.toHaveBeenCalled()
  })
  it("allows retry when the permission bridge is unavailable", async () => {
    mount()
    await prompt()
    mocks.request.mockRejectedValueOnce(
      new Error("Permission bridge unavailable")
    )
    mocks.check.mockRejectedValueOnce(new Error("Permission check unavailable"))
    fireEvent.click(screen.getByRole("button", { name: "Allow notifications" }))
    await screen.findByRole("alert")
    expect(
      screen.getByRole("button", { name: "Allow notifications" })
    ).not.toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "Allow notifications" }))
    await waitFor(() => expect(dialog()).toBeNull())
    expect(mocks.request).toHaveBeenCalledTimes(2)
  })
  it("does not show a prompt after unmounting during a permission check", async () => {
    let resolve!: (value: { receive: string }) => void
    mocks.check.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    const view = mount()
    await waitFor(() => expect(mocks.check).toHaveBeenCalled())
    view.unmount()
    resolve({ receive: "prompt" })
    await Promise.resolve()
    expect(dialog()).toBeNull()
    expect(mocks.remove).toHaveBeenCalledOnce()
  })
})
