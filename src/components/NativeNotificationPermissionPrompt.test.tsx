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
  active: true,
  listener: undefined as undefined | ((state: { isActive: boolean }) => void),
  remove: vi.fn(),
  check: vi.fn(),
  request: vi.fn(),
  settings: vi.fn(),
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => mocks.native }))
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
  mocks.active = true
  mocks.listener = undefined
  mocks.check.mockResolvedValue({ receive: "prompt" })
  mocks.request.mockResolvedValue({ receive: "granted" })
  mocks.settings.mockResolvedValue(true)
})
afterEach(cleanup)
const mount = (enabled = () => true) =>
  render(() => (
    <TranslationProvider translations={{}}>
      <NativeNotificationPermissionPrompt enabled={enabled()} />
    </TranslationProvider>
  ))
const dialog = () => screen.queryByRole("dialog")
const prompt = () => screen.findByRole("button", { name: "Allow" })
async function reopen() {
  mocks.listener!({ isActive: false })
  mocks.listener!({ isActive: true })
  await waitFor(() => expect(mocks.check).toHaveBeenCalled())
}

describe("native notification permission prompt", () => {
  it.each(["prompt", "prompt-with-rationale", "denied"])(
    "offers all three choices for %s without requesting OS permission",
    async (receive) => {
      mocks.check.mockResolvedValue({ receive })
      mount()
      await prompt()
      expect(
        screen.getByRole("button", { name: "Ignore for now" })
      ).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Ignore forever" })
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
  it("defers until the next opening and survives a shell remount", async () => {
    const view = mount()
    await prompt()
    fireEvent.click(screen.getByRole("button", { name: "Ignore for now" }))
    await waitFor(() => expect(dialog()).toBeNull())
    view.unmount()
    mocks.check.mockClear()
    mount()
    await waitFor(() => expect(mocks.check).toHaveBeenCalled())
    expect(dialog()).toBeNull()
    await reopen()
    await prompt()
  })
  it("persists ignore forever across a new process and reopens", async () => {
    const view = mount()
    await prompt()
    fireEvent.click(screen.getByRole("button", { name: "Ignore forever" }))
    await waitFor(() => expect(dialog()).toBeNull())
    view.unmount()
    resetNativeNotificationPromptForTests()
    mocks.check.mockClear()
    mount()
    await waitFor(() => expect(mocks.check).toHaveBeenCalled())
    await reopen()
    expect(dialog()).toBeNull()
    expect(mocks.request).not.toHaveBeenCalled()
  })
  it("requests OS permission only after Allow", async () => {
    mount()
    fireEvent.click(await prompt())
    await waitFor(() => expect(dialog()).toBeNull())
    expect(mocks.request).toHaveBeenCalledOnce()
    expect(mocks.settings).not.toHaveBeenCalled()
  })
  it("does not immediately re-prompt after declining the OS sheet", async () => {
    let resolve!: (value: { receive: string }) => void
    mocks.request.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    mount()
    fireEvent.click(await prompt())
    mocks.check.mockResolvedValue({ receive: "denied" })
    await reopen()
    resolve({ receive: "denied" })
    await waitFor(() => expect(dialog()).toBeNull())
    expect(mocks.request).toHaveBeenCalledOnce()
    await reopen()
    await prompt()
  })
  it("opens Settings for blocked permission and skips the return prompt", async () => {
    mocks.check.mockResolvedValue({ receive: "denied" })
    mount()
    fireEvent.click(await prompt())
    await waitFor(() => expect(dialog()).toBeNull())
    expect(mocks.settings).toHaveBeenCalledOnce()
    expect(mocks.request).not.toHaveBeenCalled()
    await reopen()
    expect(dialog()).toBeNull()
    await reopen()
    await prompt()
  })
  it("keeps the choices available if Settings cannot open", async () => {
    mocks.check.mockResolvedValue({ receive: "denied" })
    mocks.settings.mockResolvedValue(false)
    mount()
    fireEvent.click(await prompt())
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Allow" })).not.toBeDisabled()
    )
    expect(dialog()).toBeInTheDocument()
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
