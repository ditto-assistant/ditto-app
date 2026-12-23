import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// We need to test a module that caches state at module level.
// Each test group will dynamically import the module after setting up mocks.

const capacitorMock = vi.hoisted(() => ({
  isNativePlatform: false,
  platform: "web" as "android" | "ios" | "web",
}))

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => capacitorMock.isNativePlatform,
    getPlatform: () => capacitorMock.platform,
  },
}))

// ============================================================================
// Helpers to mock browser APIs
// ============================================================================

function mockNavigator(overrides: {
  userAgent?: string
  maxTouchPoints?: number
  platform?: string
}) {
  const ua = overrides.userAgent ?? "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"
  const touchPoints = overrides.maxTouchPoints ?? 0
  const platform = overrides.platform ?? "Win32"

  Object.defineProperty(globalThis, "navigator", {
    value: {
      userAgent: ua,
      maxTouchPoints: touchPoints,
      platform: platform,
    },
    writable: true,
    configurable: true,
  })
}

function mockMatchMedia(standalone = false, fullscreen = false) {
  Object.defineProperty(window, "matchMedia", {
    value: vi.fn((query: string) => ({
      matches:
        (query === "(display-mode: standalone)" && standalone) ||
        (query === "(display-mode: fullscreen)" && fullscreen),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
    writable: true,
    configurable: true,
  })
}

function mockSafeAreaBottom(value: number) {
  const originalCreateElement = document.createElement.bind(document)
  const mockElement = originalCreateElement("div")

  vi.spyOn(document, "createElement").mockReturnValue(
    mockElement as unknown as ReturnType<typeof document.createElement>
  )
  vi.spyOn(document.body, "appendChild").mockReturnValue(
    mockElement as unknown as ReturnType<typeof document.createElement>
  )
  vi.spyOn(document.body, "removeChild").mockReturnValue(
    mockElement as unknown as ReturnType<typeof document.createElement>
  )
  vi.spyOn(window, "getComputedStyle").mockReturnValue({
    paddingBottom: `${value}px`,
  } as CSSStyleDeclaration)
}

function mockDesktopApp() {
  Object.defineProperty(window, "dittoDesktop", {
    value: {
      platform: "electron",
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      onCommand: vi.fn(),
    },
    writable: true,
    configurable: true,
  })
}

// ============================================================================
// Tests
// ============================================================================

describe("platform detection utilities", () => {
  beforeEach(() => {
    vi.resetModules()
    capacitorMock.isNativePlatform = false
    capacitorMock.platform = "web"
    // Default: desktop browser
    mockNavigator({})
    mockMatchMedia(false, false)
    mockSafeAreaBottom(0)
    delete window.dittoDesktop
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // --------------------------------------------------------------------------
  // getPlatformInfo() - Core detection logic
  // --------------------------------------------------------------------------

  describe("getPlatformInfo", () => {
    describe("desktop detection", () => {
      it("should detect Windows desktop browser", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          maxTouchPoints: 0,
          platform: "Win32",
        })

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isMobile).toBe(false)
        expect(info.isIOS).toBe(false)
        expect(info.isAndroid).toBe(false)
        expect(info.isMac).toBe(false)
        expect(info.isPWA).toBe(false)
        expect(info.isDesktopApp).toBe(false)
        expect(info.safeAreaBottom).toBe(0)
      })

      it("should detect Electron desktop app", async () => {
        mockDesktopApp()

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isDesktopApp).toBe(true)
        expect(info.isPWA).toBe(false)
        expect(info.isMobile).toBe(false)
      })

      it("should detect macOS desktop browser", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
          maxTouchPoints: 0,
          platform: "MacIntel",
        })

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isMobile).toBe(false)
        expect(info.isIOS).toBe(false)
        expect(info.isAndroid).toBe(false)
        expect(info.isMac).toBe(true)
        expect(info.isSafari).toBe(false)
        expect(info.isPWA).toBe(false)
      })

      it("should detect Safari without mistaking Chromium for Safari", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15",
          maxTouchPoints: 0,
          platform: "MacIntel",
        })

        const { getPlatformInfo } = await import("./platform")
        expect(getPlatformInfo().isSafari).toBe(true)

        vi.resetModules()
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36",
          maxTouchPoints: 0,
          platform: "MacIntel",
        })

        const chromiumPlatform = await import("./platform")
        expect(chromiumPlatform.getPlatformInfo().isSafari).toBe(false)
      })

      it("should detect Linux desktop browser", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0",
          maxTouchPoints: 0,
          platform: "Linux x86_64",
        })

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isMobile).toBe(false)
        expect(info.isIOS).toBe(false)
        expect(info.isAndroid).toBe(false)
        expect(info.isMac).toBe(false)
      })
    })

    describe("iOS detection", () => {
      it("should detect iPhone", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
          maxTouchPoints: 5,
          platform: "iPhone",
        })

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isIOS).toBe(true)
        expect(info.isMobile).toBe(true)
        expect(info.isTablet).toBe(false)
        expect(info.isAndroid).toBe(false)
        expect(info.isMac).toBe(true) // isMac includes iOS for Cmd key support
      })

      it("should detect iPad via userAgent", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
          maxTouchPoints: 5,
          platform: "iPad",
        })

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isIOS).toBe(true)
        expect(info.isMobile).toBe(true)
        expect(info.isTablet).toBe(true)
        expect(info.isMac).toBe(true)
      })

      it("should detect iPod", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (iPod; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15",
          maxTouchPoints: 5,
          platform: "iPod",
        })

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isIOS).toBe(true)
      })

      it("should detect iPad Pro masquerading as Mac (macOS Safari)", async () => {
        // iPad Pro with iPadOS reports as MacIntel but has touch
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
          maxTouchPoints: 5,
          platform: "MacIntel",
        })

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isIOS).toBe(true) // MacIntel + maxTouchPoints > 1
        expect(info.isTablet).toBe(true)
        expect(info.isMac).toBe(true)
      })

      it("should NOT detect macOS desktop as iOS even with MacIntel platform", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
          maxTouchPoints: 0, // Desktop Macs have 0 touch points
          platform: "MacIntel",
        })

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isIOS).toBe(false)
        expect(info.isTablet).toBe(false)
        expect(info.isMac).toBe(true)
      })
    })

    describe("Android detection", () => {
      it("should detect Android phone", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile",
          maxTouchPoints: 5,
          platform: "Linux armv8l",
        })

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isAndroid).toBe(true)
        expect(info.isMobile).toBe(true)
        expect(info.isTablet).toBe(false)
        expect(info.isIOS).toBe(false)
        expect(info.isMac).toBe(false)
      })

      it("should detect Android tablet", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (Linux; Android 14; SM-X810) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0",
          maxTouchPoints: 5,
          platform: "Linux armv8l",
        })

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isAndroid).toBe(true)
        expect(info.isMobile).toBe(true)
        expect(info.isTablet).toBe(true)
      })

      it("should detect Android with case-insensitive matching", async () => {
        mockNavigator({
          userAgent: "Mozilla/5.0 (Linux; ANDROID 14) AppleWebKit/537.36",
          maxTouchPoints: 5,
          platform: "Linux armv8l",
        })

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isAndroid).toBe(true)
      })
    })

    describe("mobile detection combined logic", () => {
      it("should require BOTH touch AND mobile user agent for isMobile", async () => {
        // Touch screen but desktop user agent (e.g., Windows touch laptop)
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          maxTouchPoints: 10,
          platform: "Win32",
        })

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isMobile).toBe(false) // Has touch but not mobile UA
        expect(info.isTablet).toBe(false)
      })

      it("should NOT be mobile with mobile UA but no touch", async () => {
        // Mobile user agent but no touch points (unusual edge case)
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
          maxTouchPoints: 0,
          platform: "iPhone",
        })

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isMobile).toBe(false) // No touch support
      })

      it("should detect BlackBerry as mobile", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (BB10; Kbd) AppleWebKit/537.35+ (KHTML, like Gecko) Version/10.3.3.2205 Mobile Safari/537.35+ BlackBerry",
          maxTouchPoints: 1,
          platform: "BlackBerry",
        })

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isMobile).toBe(true)
      })

      it("should detect Opera Mini as mobile", async () => {
        mockNavigator({
          userAgent:
            "Opera/9.80 (Android; Opera Mini/36.2.2254/119.132; U; en) Presto/2.12.423 Version/12.16",
          maxTouchPoints: 1,
          platform: "Linux armv8l",
        })

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isMobile).toBe(true)
      })

      it("should detect WebOS device as mobile", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (webOS/2.0; U; en-US) AppleWebKit/532.2 (KHTML, like Gecko) Version/1.0 Safari/532.2 Pre/1.0",
          maxTouchPoints: 1,
          platform: "webOS",
        })

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isMobile).toBe(true)
      })
    })

    describe("PWA detection", () => {
      it("should detect standalone PWA mode", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile",
          maxTouchPoints: 5,
          platform: "Linux armv8l",
        })
        mockMatchMedia(true, false) // standalone mode
        mockSafeAreaBottom(0)

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isPWA).toBe(true)
      })

      it("should detect fullscreen PWA mode", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile",
          maxTouchPoints: 5,
          platform: "Linux armv8l",
        })
        mockMatchMedia(false, true) // fullscreen mode

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isPWA).toBe(true)
      })

      it("should detect iOS standalone mode via navigator.standalone", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
          maxTouchPoints: 5,
          platform: "iPhone",
        })
        // iOS uses navigator.standalone property
        Object.defineProperty(window.navigator, "standalone", {
          value: true,
          writable: true,
          configurable: true,
        })
        mockMatchMedia(false, false) // matchMedia doesn't match

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isPWA).toBe(true)
      })

      it("should NOT detect PWA in regular browser mode", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          maxTouchPoints: 0,
          platform: "Win32",
        })
        mockMatchMedia(false, false)

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isPWA).toBe(false)
      })
    })

    describe("safe area bottom detection", () => {
      it("should measure safe area on iOS devices", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
          maxTouchPoints: 5,
          platform: "iPhone",
        })
        mockMatchMedia(false, false)
        mockSafeAreaBottom(34) // Typical iPhone safe area

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isIOS).toBe(true)
        expect(info.safeAreaBottom).toBe(34)
      })

      it("should measure safe area for PWA mode (Android PWA)", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile",
          maxTouchPoints: 5,
          platform: "Linux armv8l",
        })
        mockMatchMedia(true, false) // PWA mode
        mockSafeAreaBottom(24)

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.isPWA).toBe(true)
        expect(info.safeAreaBottom).toBe(24)
      })

      it("should return 0 safe area for non-iOS non-PWA desktop", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          maxTouchPoints: 0,
          platform: "Win32",
        })
        mockMatchMedia(false, false)

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.safeAreaBottom).toBe(0)
      })

      it("should handle NaN from getComputedStyle gracefully", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
          maxTouchPoints: 5,
          platform: "iPhone",
        })
        mockMatchMedia(false, false)
        // Mock returns non-numeric paddingBottom
        const originalCreateElement = document.createElement.bind(document)
        const mockElement = originalCreateElement("div")
        vi.spyOn(document, "createElement").mockReturnValue(
          mockElement as unknown as ReturnType<typeof document.createElement>
        )
        vi.spyOn(document.body, "appendChild").mockReturnValue(
          mockElement as unknown as ReturnType<typeof document.createElement>
        )
        vi.spyOn(document.body, "removeChild").mockReturnValue(
          mockElement as unknown as ReturnType<typeof document.createElement>
        )
        vi.spyOn(window, "getComputedStyle").mockReturnValue({
          paddingBottom: "auto",
        } as CSSStyleDeclaration)

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.safeAreaBottom).toBe(0) // parseInt("auto") => NaN => || 0
      })

      it("should handle empty string from getComputedStyle", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
          maxTouchPoints: 5,
          platform: "iPhone",
        })
        mockMatchMedia(false, false)
        const originalCreateElement = document.createElement.bind(document)
        const mockElement = originalCreateElement("div")
        vi.spyOn(document, "createElement").mockReturnValue(
          mockElement as unknown as ReturnType<typeof document.createElement>
        )
        vi.spyOn(document.body, "appendChild").mockReturnValue(
          mockElement as unknown as ReturnType<typeof document.createElement>
        )
        vi.spyOn(document.body, "removeChild").mockReturnValue(
          mockElement as unknown as ReturnType<typeof document.createElement>
        )
        vi.spyOn(window, "getComputedStyle").mockReturnValue({
          paddingBottom: "",
        } as CSSStyleDeclaration)

        const { getPlatformInfo } = await import("./platform")
        const info = getPlatformInfo()

        expect(info.safeAreaBottom).toBe(0) // parseInt("") => NaN => || 0
      })
    })

    describe("caching behavior", () => {
      it("should cache platform info after first call", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
          maxTouchPoints: 5,
          platform: "iPhone",
        })
        mockMatchMedia(false, false)
        mockSafeAreaBottom(34)

        const { getPlatformInfo } = await import("./platform")

        const info1 = getPlatformInfo()
        const info2 = getPlatformInfo()

        // Should be the exact same object reference
        expect(info1).toBe(info2)
      })

      it("should return cached value even if navigator changes", async () => {
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
          maxTouchPoints: 5,
          platform: "iPhone",
        })
        mockMatchMedia(false, false)
        mockSafeAreaBottom(34)

        const { getPlatformInfo } = await import("./platform")

        const info1 = getPlatformInfo()
        expect(info1.isIOS).toBe(true)

        // Change navigator after caching
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
          maxTouchPoints: 0,
          platform: "Win32",
        })

        const info2 = getPlatformInfo()
        expect(info2.isIOS).toBe(true) // Still cached as iOS
        expect(info1).toBe(info2)
      })

      it("should compute fresh values after module reload", async () => {
        // First load - iPhone
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
          maxTouchPoints: 5,
          platform: "iPhone",
        })
        mockMatchMedia(false, false)
        mockSafeAreaBottom(34)

        const mod1 = await import("./platform")
        const info1 = mod1.getPlatformInfo()
        expect(info1.isIOS).toBe(true)

        // Reset modules and change to Android
        vi.resetModules()
        mockNavigator({
          userAgent:
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile",
          maxTouchPoints: 5,
          platform: "Linux armv8l",
        })
        mockMatchMedia(false, false)
        mockSafeAreaBottom(0)

        const mod2 = await import("./platform")
        const info2 = mod2.getPlatformInfo()
        expect(info2.isAndroid).toBe(true)
        expect(info2.isIOS).toBe(false)
      })
    })
  })

  // --------------------------------------------------------------------------
  // getPlatformString()
  // --------------------------------------------------------------------------

  describe("getPlatformString", () => {
    it('should return "pwa" when in PWA mode', async () => {
      mockNavigator({
        userAgent:
          "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile",
        maxTouchPoints: 5,
        platform: "Linux armv8l",
      })
      mockMatchMedia(true, false)
      mockSafeAreaBottom(0)

      const { getPlatformString } = await import("./platform")
      expect(getPlatformString()).toBe("pwa")
    })

    it('should return "web" when NOT in PWA mode', async () => {
      mockNavigator({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        maxTouchPoints: 0,
        platform: "Win32",
      })
      mockMatchMedia(false, false)

      const { getPlatformString } = await import("./platform")
      expect(getPlatformString()).toBe("web")
    })

    it('should return "desktop" when running in Electron', async () => {
      mockDesktopApp()

      const { getPlatformString } = await import("./platform")
      expect(getPlatformString()).toBe("desktop")
    })

    it('should return "web" for desktop macOS browser', async () => {
      mockNavigator({
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
        maxTouchPoints: 0,
        platform: "MacIntel",
      })
      mockMatchMedia(false, false)

      const { getPlatformString } = await import("./platform")
      expect(getPlatformString()).toBe("web")
    })

    it('should return "pwa" for iOS PWA', async () => {
      mockNavigator({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        maxTouchPoints: 5,
        platform: "iPhone",
      })
      mockMatchMedia(true, false)
      mockSafeAreaBottom(34)

      const { getPlatformString } = await import("./platform")
      expect(getPlatformString()).toBe("pwa")
    })

    it('should return "android" for native Android', async () => {
      capacitorMock.isNativePlatform = true
      capacitorMock.platform = "android"
      mockNavigator({
        userAgent:
          "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile",
        maxTouchPoints: 5,
        platform: "Linux armv8l",
      })
      mockMatchMedia(false, false)

      const { getPlatformString } = await import("./platform")
      expect(getPlatformString()).toBe("android")
    })

    it('should return "ios" for native iOS', async () => {
      capacitorMock.isNativePlatform = true
      capacitorMock.platform = "ios"
      mockNavigator({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        maxTouchPoints: 5,
        platform: "iPhone",
      })
      mockMatchMedia(false, false)

      const { getPlatformString } = await import("./platform")
      expect(getPlatformString()).toBe("ios")
    })
  })

  // --------------------------------------------------------------------------
  // applyPlatformClasses()
  // --------------------------------------------------------------------------

  describe("applyPlatformClasses", () => {
    it("should add platform-ios class for iOS devices", async () => {
      mockNavigator({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        maxTouchPoints: 5,
        platform: "iPhone",
      })
      mockMatchMedia(false, false)
      mockSafeAreaBottom(34)

      const { applyPlatformClasses } = await import("./platform")
      applyPlatformClasses()

      expect(document.body.classList.contains("platform-ios")).toBe(true)
      expect(document.body.classList.contains("platform-mobile")).toBe(true)
      expect(document.body.classList.contains("platform-android")).toBe(false)
    })

    it("should add platform-android class for Android devices", async () => {
      mockNavigator({
        userAgent:
          "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile",
        maxTouchPoints: 5,
        platform: "Linux armv8l",
      })
      mockMatchMedia(false, false)
      mockSafeAreaBottom(0)

      const { applyPlatformClasses } = await import("./platform")
      applyPlatformClasses()

      expect(document.body.classList.contains("platform-android")).toBe(true)
      expect(document.body.classList.contains("platform-mobile")).toBe(true)
      expect(document.body.classList.contains("platform-ios")).toBe(false)
    })

    it("should add platform-pwa class when in PWA mode", async () => {
      mockNavigator({
        userAgent:
          "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile",
        maxTouchPoints: 5,
        platform: "Linux armv8l",
      })
      mockMatchMedia(true, false)
      mockSafeAreaBottom(0)

      const { applyPlatformClasses } = await import("./platform")
      applyPlatformClasses()

      expect(document.body.classList.contains("platform-pwa")).toBe(true)
      expect(document.body.classList.contains("platform-android")).toBe(true)
      expect(document.body.classList.contains("platform-mobile")).toBe(true)
    })

    it("should NOT add any platform classes for desktop browser", async () => {
      mockNavigator({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        maxTouchPoints: 0,
        platform: "Win32",
      })
      mockMatchMedia(false, false)

      const { applyPlatformClasses } = await import("./platform")
      applyPlatformClasses()

      expect(document.body.classList.contains("platform-ios")).toBe(false)
      expect(document.body.classList.contains("platform-android")).toBe(false)
      expect(document.body.classList.contains("platform-pwa")).toBe(false)
      expect(document.body.classList.contains("platform-mobile")).toBe(false)
    })

    it("should remove existing platform classes before adding new ones", async () => {
      // Pre-add some classes
      document.body.classList.add(
        "platform-ios",
        "platform-android",
        "platform-native",
        "platform-pwa",
        "platform-mobile",
        "platform-desktop-app"
      )

      mockNavigator({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        maxTouchPoints: 0,
        platform: "Win32",
      })
      mockMatchMedia(false, false)

      const { applyPlatformClasses } = await import("./platform")
      applyPlatformClasses()

      // All should be removed for desktop
      expect(document.body.classList.contains("platform-ios")).toBe(false)
      expect(document.body.classList.contains("platform-android")).toBe(false)
      expect(document.body.classList.contains("platform-native")).toBe(false)
      expect(document.body.classList.contains("platform-pwa")).toBe(false)
      expect(document.body.classList.contains("platform-mobile")).toBe(false)
      expect(document.body.classList.contains("platform-desktop-app")).toBe(
        false
      )
    })

    it("should add platform-desktop-app class for Electron", async () => {
      mockDesktopApp()

      const { applyPlatformClasses } = await import("./platform")
      applyPlatformClasses()

      expect(document.body.classList.contains("platform-desktop-app")).toBe(
        true
      )
      expect(document.body.classList.contains("platform-pwa")).toBe(false)
      expect(document.body.classList.contains("platform-native")).toBe(false)
    })

    it("should not affect non-platform classes on body", async () => {
      document.body.classList.add("custom-class", "another-class")

      mockNavigator({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        maxTouchPoints: 5,
        platform: "iPhone",
      })
      mockMatchMedia(false, false)
      mockSafeAreaBottom(34)

      const { applyPlatformClasses } = await import("./platform")
      applyPlatformClasses()

      expect(document.body.classList.contains("custom-class")).toBe(true)
      expect(document.body.classList.contains("another-class")).toBe(true)
      expect(document.body.classList.contains("platform-ios")).toBe(true)
    })

    it("should add multiple platform classes for iOS PWA", async () => {
      mockNavigator({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        maxTouchPoints: 5,
        platform: "iPhone",
      })
      mockMatchMedia(true, false) // PWA mode
      mockSafeAreaBottom(34)

      const { applyPlatformClasses } = await import("./platform")
      applyPlatformClasses()

      expect(document.body.classList.contains("platform-ios")).toBe(true)
      expect(document.body.classList.contains("platform-pwa")).toBe(true)
      expect(document.body.classList.contains("platform-mobile")).toBe(true)
      expect(document.body.classList.contains("platform-android")).toBe(false)
    })
  })

  // --------------------------------------------------------------------------
  // PlatformInfo interface shape
  // --------------------------------------------------------------------------

  describe("PlatformInfo interface", () => {
    it("should return an object with all expected properties", async () => {
      mockNavigator({})
      mockMatchMedia(false, false)

      const { getPlatformInfo } = await import("./platform")
      const info = getPlatformInfo()

      expect(info).toHaveProperty("isMobile")
      expect(info).toHaveProperty("isIOS")
      expect(info).toHaveProperty("isAndroid")
      expect(info).toHaveProperty("isDesktopApp")
      expect(info).toHaveProperty("isMac")
      expect(info).toHaveProperty("isSafari")
      expect(info).toHaveProperty("isPWA")
      expect(info).toHaveProperty("safeAreaBottom")
    })

    it("should have boolean values for detection flags", async () => {
      mockNavigator({})
      mockMatchMedia(false, false)

      const { getPlatformInfo } = await import("./platform")
      const info = getPlatformInfo()

      expect(typeof info.isMobile).toBe("boolean")
      expect(typeof info.isIOS).toBe("boolean")
      expect(typeof info.isAndroid).toBe("boolean")
      expect(typeof info.isDesktopApp).toBe("boolean")
      expect(typeof info.isMac).toBe("boolean")
      expect(typeof info.isSafari).toBe("boolean")
      expect(typeof info.isPWA).toBe("boolean")
    })

    it("should have numeric value for safeAreaBottom", async () => {
      mockNavigator({})
      mockMatchMedia(false, false)

      const { getPlatformInfo } = await import("./platform")
      const info = getPlatformInfo()

      expect(typeof info.safeAreaBottom).toBe("number")
      expect(info.safeAreaBottom).toBeGreaterThanOrEqual(0)
    })
  })

  // --------------------------------------------------------------------------
  // Edge cases
  // --------------------------------------------------------------------------

  describe("edge cases", () => {
    it("should handle empty user agent string", async () => {
      mockNavigator({
        userAgent: "",
        maxTouchPoints: 0,
        platform: "",
      })
      mockMatchMedia(false, false)

      const { getPlatformInfo } = await import("./platform")
      const info = getPlatformInfo()

      expect(info.isMobile).toBe(false)
      expect(info.isIOS).toBe(false)
      expect(info.isAndroid).toBe(false)
      expect(info.isMac).toBe(false)
    })

    it("should handle IEMobile user agent", async () => {
      mockNavigator({
        userAgent:
          "Mozilla/5.0 (Windows Phone 10.0; Android 6.0.1; IEMobile/11.0) like iPhone OS 9_3",
        maxTouchPoints: 2,
        platform: "Win32",
      })
      mockMatchMedia(false, false)

      const { getPlatformInfo } = await import("./platform")
      const info = getPlatformInfo()

      expect(info.isMobile).toBe(true) // IEMobile matches mobile UA
    })

    it("should handle ChromeOS-like platform", async () => {
      mockNavigator({
        userAgent:
          "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        maxTouchPoints: 0,
        platform: "Linux x86_64",
      })
      mockMatchMedia(false, false)

      const { getPlatformInfo } = await import("./platform")
      const info = getPlatformInfo()

      expect(info.isMobile).toBe(false)
      expect(info.isAndroid).toBe(false)
    })
  })
})
