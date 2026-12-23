import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  android: false,
  setEnabled: vi.fn().mockResolvedValue(undefined),
}))
vi.mock("./platform", () => ({
  getPlatformInfo: () => ({ isAndroid: mocks.android }),
}))
vi.mock("./systemBars", () => ({
  setAndroidKeyboardMotionEnabled: mocks.setEnabled,
}))
import { setAndroidRenderingStabilityEnabled } from "./androidRenderingStability"
import {
  installNativeKeyboardMotion,
  NATIVE_KEYBOARD_MOTION_EVENT,
} from "./nativeKeyboardMotion"

let dispose: (() => void) | undefined
const animations: {
  startTime: number | null
  cancel: ReturnType<typeof vi.fn>
  finished: Promise<void>
}[] = []
function send(duration = 240, delay = 0) {
  window.__dittoKeyboardMotion = {
    width: 390,
    height: 844,
    heights: [844, 508],
    duration,
    startedAt: Date.now() - delay,
  }
  window.dispatchEvent(new Event(NATIVE_KEYBOARD_MOTION_EVENT))
}
function expectReleased() {
  expect(document.body.classList.contains("native-keyboard-motion")).toBe(false)
  expect(document.body.classList.contains("kb-open")).toBe(false)
  expect(document.body.classList.contains("ios-keyboard-open")).toBe(false)
  for (const property of [
    "--native-keyboard-height",
    "--keyboard-height",
    "--ios-keyboard-height",
  ])
    expect(document.documentElement.style.getPropertyValue(property)).toBe("")
}

beforeEach(() => {
  mocks.android = false
  mocks.setEnabled.mockClear()
  animations.length = 0
  document.body.className = "platform-native platform-ios"
  document.body.innerHTML =
    '<main class="product-shell"></main><div class="mobile-command-region"><input id="composer"></div><input id="other">'
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 390,
  })
  vi.stubGlobal("matchMedia", () => ({ matches: true }))
  Object.defineProperty(HTMLElement.prototype, "animate", {
    configurable: true,
    value: vi.fn(() => {
      const animation = {
        startTime: null,
        cancel: vi.fn(),
        finished: new Promise<void>(() => {}),
      }
      animations.push(animation)
      return animation as unknown as Animation
    }),
  })
})
afterEach(() => {
  setAndroidRenderingStabilityEnabled(false)
  dispose?.()
  dispose = undefined
  delete window.__dittoKeyboardMotion
  document.body.innerHTML = ""
  document.body.className = ""
  document.documentElement.removeAttribute("style")
  delete (HTMLElement.prototype as Partial<HTMLElement>).animate
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("native keyboard timeline ownership", () => {
  it("maps the native clock after device sleep and accounts for bridge delay", () => {
    // Sleep advances wall time without advancing this browser's monotonic timer.
    vi.spyOn(performance, "now").mockReturnValue(1000)
    vi.spyOn(Date, "now").mockReturnValue(
      performance.timeOrigin + 1000 + 3_600_000
    )
    dispose = installNativeKeyboardMotion()
    send(240, 80)
    expect(animations[0].startTime).toBe(920)
  })
  it("uses the final geometry for a timeline already completed during delivery", () => {
    vi.spyOn(performance, "now").mockReturnValue(1000)
    vi.spyOn(Date, "now").mockReturnValue(
      performance.timeOrigin + 1000 + 3_600_000
    )
    dispose = installNativeKeyboardMotion()
    send(240, 300)
    expect(animations).toHaveLength(0)
    expect(
      document.documentElement.style.getPropertyValue(
        "--native-keyboard-height"
      )
    ).toBe("508px")
  })
  it("releases every owned keyboard flag and height on disposal", () => {
    dispose = installNativeKeyboardMotion()
    send(0)
    expect(document.body.classList.contains("ios-keyboard-open")).toBe(true)
    dispose()
    dispose = undefined
    expectReleased()
  })
  it("animates the Android composer without reflowing the shell on every frame", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      }
    )
    mocks.android = true
    document.body.className = "platform-native platform-android"
    const shell = document.querySelector<HTMLElement>(".product-shell")!
    const footer = document.querySelector<HTMLElement>(
      ".mobile-command-region"
    )!
    shell.style.height = "95%"
    shell.append(footer)
    document.querySelector<HTMLElement>("#composer")!.focus()
    dispose = installNativeKeyboardMotion()
    send()
    expect(animations).toHaveLength(1)
    expect(vi.mocked(footer.animate).mock.contexts[0]).toBe(footer)
    expect(footer.hasAttribute("data-native-keyboard-animating")).toBe(true)
    send(0)
    expect(animations[0].cancel).toHaveBeenCalledTimes(1)
    expect(footer.hasAttribute("data-native-keyboard-animating")).toBe(false)
    expect(shell.childElementCount).toBe(1)
    dispose()
    dispose = undefined
    expect(shell.style.height).toBe("95%")
  })

  it("hands Android back to viewport resizing and can reopen the composer", () => {
    mocks.android = true
    document.body.className = "platform-native platform-android"
    document.querySelector<HTMLElement>("#composer")!.focus()
    dispose = installNativeKeyboardMotion()
    send(0)
    expect(document.body.classList.contains("kb-open")).toBe(true)
    document.querySelector<HTMLElement>("#other")!.focus()
    expectReleased()
    expect(
      document.querySelector<HTMLElement>(".product-shell")!.style.height
    ).toBe("")
    expect(mocks.setEnabled).toHaveBeenLastCalledWith(false)
    expect(window.__dittoKeyboardMotion).toBeUndefined()
    document.querySelector<HTMLElement>("#composer")!.focus()
    send(0)
    expect(mocks.setEnabled).toHaveBeenLastCalledWith(true)
    expect(document.body.classList.contains("kb-open")).toBe(true)
  })
  it("does not clear viewport-owned state when native geometry was never acquired", () => {
    mocks.android = true
    document.body.className = "platform-native platform-android kb-open"
    document.documentElement.style.setProperty("--keyboard-height", "300px")
    dispose = installNativeKeyboardMotion()
    dispose()
    dispose = undefined
    expect(document.body.classList.contains("kb-open")).toBe(true)
    expect(
      document.documentElement.style.getPropertyValue("--keyboard-height")
    ).toBe("300px")
  })

  it("releases stale Android fixed keyboard geometry on orientation change when stability flag is on", () => {
    mocks.android = true
    setAndroidRenderingStabilityEnabled(true)
    document.body.className = "platform-native platform-android"
    document.querySelector<HTMLElement>("#composer")!.focus()
    dispose = installNativeKeyboardMotion()
    send(0)
    expect(document.body.classList.contains("native-keyboard-motion")).toBe(
      true
    )
    expect(
      document.querySelector<HTMLElement>(".product-shell")!.style.height
    ).toBe("508px")
    expect(
      document.documentElement.style.getPropertyValue(
        "--native-keyboard-height"
      )
    ).toBe("")
    expect(
      document.documentElement.style.getPropertyValue("--keyboard-height")
    ).toBe("")

    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: 844,
    })
    window.dispatchEvent(new Event("orientationchange"))

    expectReleased()
    expect(
      document.querySelector<HTMLElement>(".product-shell")!.style.height
    ).toBe("")
    expect(mocks.setEnabled).toHaveBeenLastCalledWith(false)
    expect(window.__dittoKeyboardMotion).toBeUndefined()
  })

  it("releases Android keyboard ownership when tapping outside a hidden composer under stability flag", () => {
    mocks.android = true
    setAndroidRenderingStabilityEnabled(true)
    document.body.className = "platform-native platform-android"
    const region = document.querySelector<HTMLElement>(
      ".mobile-command-region"
    )!
    document.querySelector<HTMLElement>("#composer")!.focus()
    dispose = installNativeKeyboardMotion()
    send(0)
    expect(document.body.classList.contains("kb-open")).toBe(true)

    region.classList.add("is-composer-hidden")
    const shell = document.querySelector<HTMLElement>(".product-shell")!
    shell.dispatchEvent(new Event("pointerdown", { bubbles: true }))

    expectReleased()
    expect(mocks.setEnabled).toHaveBeenLastCalledWith(false)
    expect(window.__dittoKeyboardMotion).toBeUndefined()
  })
})
