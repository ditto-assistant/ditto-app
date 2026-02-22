import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PlatformInfo } from "./platform"

/**
 * Comprehensive tests for platform detection utilities
 *
 * Tests cover:
 * - getPlatformInfo(): Platform detection for iOS, Android, macOS, PWA, mobile
 * - getPlatformString(): PWA vs web string output
 * - applyPlatformClasses(): DOM class management on document.body
 * - Singleton caching: Ensures platform info is computed once per session
 * - Safe area bottom detection: CSS env() measurement
 * - Edge cases: SSR-like environments, unusual user agents, iPad detection
 */

// Helper to set up navigator and window mocks for platform detection
function mockPlatform(options: {
  userAgent?: string
  platform?: string
  maxTouchPoints?: number
  standalone?: boolean
  matchMedia?: Record<string, boolean>
}) {
  const {
    userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    platform = "Win32",
    maxTouchPoints = 0,
    standalone,
    matchMedia: mediaMatches = {},
  } = options

  Object.defineProperty(navigator, "userAgent", {
    value: userAgent,
    configurable: true,
  })
  Object.defineProperty(navigator, "platform", {
    value: platform,
    configurable: true,
  })
  Object.defineProperty(navigator, "maxTouchPoints", {
    value: maxTouchPoints,
    configurable: true,
  })

  // Always set standalone - either to the requested value or delete it
  if (standalone !== undefined) {
    Object.defineProperty(navigator, "standalone", {
      value: standalone,
      configurable: true,
    })
  } else {
    // Ensure standalone is not present (may have been set by a previous test)
    // We can't delete from navigator directly, so set to undefined and adjust the check
    // The safest approach is to redefine it as a non-enumerable, non-"in" property
    // Since we can't truly delete navigator properties in jsdom, we set it to undefined
    try {
      Object.defineProperty(navigator, "standalone", {
        value: undefined,
        configurable: true,
      })
    } catch {
      // Property may not exist yet, that's fine
    }
  }

  // Mock matchMedia for PWA detection
  window.matchMedia = vi.fn((query: string) => ({
    matches: mediaMatches[query] ?? false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia

  // Mock getComputedStyle for safe area detection
  window.getComputedStyle = vi.fn(() => ({
    paddingBottom: "0px",
  })) as unknown as typeof window.getComputedStyle
}

describe("platform", () => {
  // We need to reset modules before each test to clear the singleton cache
  let getPlatformInfo: () => PlatformInfo
  let getPlatformString: () => "pwa" | "web"
  let applyPlatformClasses: () => void

  beforeEach(async () => {
    vi.resetModules()

    // Set up default mocks before importing
    mockPlatform({})

    // Re-import to get fresh module with cleared cache
    const mod = await import("./platform")
    getPlatformInfo = mod.getPlatformInfo
    getPlatformString = mod.getPlatformString
    applyPlatformClasses = mod.applyPlatformClasses
  })

  afterEach(() => {
    vi.restoreAllMocks()
    // Clean up body classes
    document.body.className = ""
  })

  // ===========================================================================
  // Desktop platforms
  // ===========================================================================
  describe("getPlatformInfo - Desktop platforms", () => {
    it("should detect Windows desktop correctly", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        platform: "Win32",
        maxTouchPoints: 0,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isMobile).toBe(false)
      expect(info.isIOS).toBe(false)
      expect(info.isAndroid).toBe(false)
      expect(info.isMac).toBe(false)
      expect(info.isPWA).toBe(false)
      expect(info.safeAreaBottom).toBe(0)
    })

    it("should detect macOS desktop correctly", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
        platform: "MacIntel",
        maxTouchPoints: 0,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isMobile).toBe(false)
      expect(info.isIOS).toBe(false)
      expect(info.isAndroid).toBe(false)
      expect(info.isMac).toBe(true)
      expect(info.isPWA).toBe(false)
    })

    it("should detect Linux desktop correctly", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
        platform: "Linux x86_64",
        maxTouchPoints: 0,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isMobile).toBe(false)
      expect(info.isIOS).toBe(false)
      expect(info.isAndroid).toBe(false)
      expect(info.isMac).toBe(false)
      expect(info.isPWA).toBe(false)
    })
  })

  // ===========================================================================
  // iOS detection
  // ===========================================================================
  describe("getPlatformInfo - iOS detection", () => {
    it("should detect iPhone correctly", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        platform: "iPhone",
        maxTouchPoints: 5,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isIOS).toBe(true)
      expect(info.isMobile).toBe(true)
      expect(info.isMac).toBe(true) // isMac includes iOS for Cmd key support
      expect(info.isAndroid).toBe(false)
    })

    it("should detect iPad via user agent", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        platform: "iPad",
        maxTouchPoints: 5,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isIOS).toBe(true)
      expect(info.isMac).toBe(true)
    })

    it("should detect iPod touch", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (iPod touch; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15",
        platform: "iPod",
        maxTouchPoints: 5,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isIOS).toBe(true)
      expect(info.isMac).toBe(true)
    })

    it("should detect modern iPad (reports as MacIntel with touch)", async () => {
      // iPadOS 13+ reports as MacIntel in user agent
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
        platform: "MacIntel",
        maxTouchPoints: 5, // > 1, so detected as iOS
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isIOS).toBe(true)
      expect(info.isMac).toBe(true)
    })

    it("should NOT detect MacIntel with 0 touch points as iOS", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
        platform: "MacIntel",
        maxTouchPoints: 0,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isIOS).toBe(false)
      expect(info.isMac).toBe(true) // Still macOS though
    })

    it("should NOT detect MacIntel with exactly 1 touch point as iOS", async () => {
      // Some Mac laptops have trackpad reported as 1 touch point
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
        platform: "MacIntel",
        maxTouchPoints: 1,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isIOS).toBe(false)
    })
  })

  // ===========================================================================
  // Android detection
  // ===========================================================================
  describe("getPlatformInfo - Android detection", () => {
    it("should detect Android phone correctly", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36",
        platform: "Linux armv8l",
        maxTouchPoints: 5,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isAndroid).toBe(true)
      expect(info.isMobile).toBe(true)
      expect(info.isIOS).toBe(false)
      expect(info.isMac).toBe(false)
    })

    it("should detect Android tablet correctly", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Linux; Android 14; SM-X810) AppleWebKit/537.36",
        platform: "Linux armv8l",
        maxTouchPoints: 10,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isAndroid).toBe(true)
      expect(info.isMobile).toBe(true)
    })

    it("should detect Android in lowercase user agent", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent: "dalvik/2.1.0 (linux; u; android 14; pixel 8)",
        platform: "Linux armv8l",
        maxTouchPoints: 5,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isAndroid).toBe(true)
    })
  })

  // ===========================================================================
  // Mobile detection (requires both touch AND mobile UA)
  // ===========================================================================
  describe("getPlatformInfo - Mobile detection", () => {
    it("should NOT detect desktop with touch screen as mobile", async () => {
      // Touch-enabled Windows laptop
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        platform: "Win32",
        maxTouchPoints: 10,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isMobile).toBe(false)
    })

    it("should NOT detect mobile UA without touch as mobile", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        platform: "iPhone",
        maxTouchPoints: 0, // No touch - unusual but possible in emulators
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isMobile).toBe(false) // Need both touch AND mobile UA
    })

    it("should detect Opera Mini as mobile", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 OPR/68.0 Opera Mini/68.0",
        platform: "Linux armv8l",
        maxTouchPoints: 5,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isMobile).toBe(true)
    })

    it("should detect BlackBerry as mobile", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (BB10; Kbd) AppleWebKit/537.35+ (KHTML, like Gecko) Version/10.3 Mobile BlackBerry/10.3",
        platform: "BlackBerry",
        maxTouchPoints: 1,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isMobile).toBe(true)
    })

    it("should detect WebOS as mobile", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (webOS/2.0; U; en-US) AppleWebKit/525.27.1 (KHTML, like Gecko)",
        platform: "webOS",
        maxTouchPoints: 1,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isMobile).toBe(true)
    })
  })

  // ===========================================================================
  // PWA detection
  // ===========================================================================
  describe("getPlatformInfo - PWA detection", () => {
    it("should detect standalone display mode as PWA", async () => {
      vi.resetModules()
      mockPlatform({
        matchMedia: { "(display-mode: standalone)": true },
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isPWA).toBe(true)
    })

    it("should detect fullscreen display mode as PWA", async () => {
      vi.resetModules()
      mockPlatform({
        matchMedia: { "(display-mode: fullscreen)": true },
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isPWA).toBe(true)
    })

    it("should detect iOS standalone mode as PWA", async () => {
      vi.resetModules()
      mockPlatform({
        standalone: true,
        matchMedia: {},
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isPWA).toBe(true)
    })

    it("should NOT detect browser mode as PWA", async () => {
      vi.resetModules()
      mockPlatform({
        matchMedia: {
          "(display-mode: standalone)": false,
          "(display-mode: fullscreen)": false,
        },
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isPWA).toBe(false)
    })

    it("should detect iOS PWA and set safeAreaBottom", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        platform: "iPhone",
        maxTouchPoints: 5,
        standalone: true,
      })
      // Override getComputedStyle to return safe area
      window.getComputedStyle = vi.fn(
        () =>
          ({
            paddingBottom: "34px",
          }) as unknown as CSSStyleDeclaration
      )
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isIOS).toBe(true)
      expect(info.safeAreaBottom).toBe(34)
    })

    it("should detect Android PWA safe area", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36",
        platform: "Linux armv8l",
        maxTouchPoints: 5,
        matchMedia: { "(display-mode: standalone)": true },
      })
      window.getComputedStyle = vi.fn(
        () =>
          ({
            paddingBottom: "24px",
          }) as unknown as CSSStyleDeclaration
      )
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isPWA).toBe(true)
      expect(info.safeAreaBottom).toBe(24)
    })

    it("should return 0 safeAreaBottom for non-iOS non-PWA", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        platform: "Win32",
        maxTouchPoints: 0,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.safeAreaBottom).toBe(0)
    })
  })

  // ===========================================================================
  // Safe area bottom edge cases
  // ===========================================================================
  describe("getPlatformInfo - Safe area bottom", () => {
    it("should handle NaN paddingBottom gracefully", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        platform: "iPhone",
        maxTouchPoints: 5,
      })
      window.getComputedStyle = vi.fn(
        () =>
          ({
            paddingBottom: "auto",
          }) as unknown as CSSStyleDeclaration
      )
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      // parseInt("auto") = NaN, || 0 should return 0
      expect(info.safeAreaBottom).toBe(0)
    })

    it("should handle empty string paddingBottom", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        platform: "iPhone",
        maxTouchPoints: 5,
      })
      window.getComputedStyle = vi.fn(
        () =>
          ({
            paddingBottom: "",
          }) as unknown as CSSStyleDeclaration
      )
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.safeAreaBottom).toBe(0)
    })
  })

  // ===========================================================================
  // Singleton caching
  // ===========================================================================
  describe("getPlatformInfo - Singleton caching", () => {
    it("should return the same object reference on subsequent calls", () => {
      const info1 = getPlatformInfo()
      const info2 = getPlatformInfo()

      expect(info1).toBe(info2) // Same reference, not just equal
    })

    it("should not recalculate when navigator changes after first call", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        platform: "Win32",
        maxTouchPoints: 0,
      })
      const mod = await import("./platform")

      const firstResult = mod.getPlatformInfo()
      expect(firstResult.isIOS).toBe(false)

      // Change navigator - should NOT affect cached result
      Object.defineProperty(navigator, "userAgent", {
        value:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        configurable: true,
      })

      const secondResult = mod.getPlatformInfo()
      expect(secondResult.isIOS).toBe(false) // Still cached as not iOS
      expect(secondResult).toBe(firstResult)
    })
  })

  // ===========================================================================
  // getPlatformString
  // ===========================================================================
  describe("getPlatformString", () => {
    it("should return 'web' for browser mode", async () => {
      vi.resetModules()
      mockPlatform({
        matchMedia: {
          "(display-mode: standalone)": false,
          "(display-mode: fullscreen)": false,
        },
      })
      const mod = await import("./platform")

      expect(mod.getPlatformString()).toBe("web")
    })

    it("should return 'pwa' for standalone mode", async () => {
      vi.resetModules()
      mockPlatform({
        matchMedia: { "(display-mode: standalone)": true },
      })
      const mod = await import("./platform")

      expect(mod.getPlatformString()).toBe("pwa")
    })

    it("should return 'pwa' for fullscreen mode", async () => {
      vi.resetModules()
      mockPlatform({
        matchMedia: { "(display-mode: fullscreen)": true },
      })
      const mod = await import("./platform")

      expect(mod.getPlatformString()).toBe("pwa")
    })

    it("should return 'pwa' for iOS standalone", async () => {
      vi.resetModules()
      mockPlatform({
        standalone: true,
      })
      const mod = await import("./platform")

      expect(mod.getPlatformString()).toBe("pwa")
    })
  })

  // ===========================================================================
  // applyPlatformClasses
  // ===========================================================================
  describe("applyPlatformClasses", () => {
    it("should add platform-ios class for iOS devices", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        platform: "iPhone",
        maxTouchPoints: 5,
      })
      const mod = await import("./platform")
      mod.applyPlatformClasses()

      expect(document.body.classList.contains("platform-ios")).toBe(true)
      expect(document.body.classList.contains("platform-mobile")).toBe(true)
      expect(document.body.classList.contains("platform-android")).toBe(false)
    })

    it("should add platform-android class for Android devices", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36",
        platform: "Linux armv8l",
        maxTouchPoints: 5,
      })
      const mod = await import("./platform")
      mod.applyPlatformClasses()

      expect(document.body.classList.contains("platform-android")).toBe(true)
      expect(document.body.classList.contains("platform-mobile")).toBe(true)
      expect(document.body.classList.contains("platform-ios")).toBe(false)
    })

    it("should add platform-pwa class for PWA mode", async () => {
      vi.resetModules()
      mockPlatform({
        matchMedia: { "(display-mode: standalone)": true },
      })
      const mod = await import("./platform")
      mod.applyPlatformClasses()

      expect(document.body.classList.contains("platform-pwa")).toBe(true)
    })

    it("should add no platform classes for desktop browser", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        platform: "Win32",
        maxTouchPoints: 0,
      })
      const mod = await import("./platform")
      mod.applyPlatformClasses()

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
        "platform-pwa",
        "platform-mobile"
      )

      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        platform: "Win32",
        maxTouchPoints: 0,
      })
      const mod = await import("./platform")
      mod.applyPlatformClasses()

      // All platform classes should be removed for a desktop browser
      expect(document.body.classList.contains("platform-ios")).toBe(false)
      expect(document.body.classList.contains("platform-android")).toBe(false)
      expect(document.body.classList.contains("platform-pwa")).toBe(false)
      expect(document.body.classList.contains("platform-mobile")).toBe(false)
    })

    it("should preserve non-platform classes", async () => {
      document.body.classList.add("custom-class", "another-class")

      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        platform: "iPhone",
        maxTouchPoints: 5,
      })
      const mod = await import("./platform")
      mod.applyPlatformClasses()

      // Custom classes should be preserved
      expect(document.body.classList.contains("custom-class")).toBe(true)
      expect(document.body.classList.contains("another-class")).toBe(true)
      // Platform classes should be added
      expect(document.body.classList.contains("platform-ios")).toBe(true)
    })

    it("should add multiple platform classes for iOS PWA on mobile", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        platform: "iPhone",
        maxTouchPoints: 5,
        standalone: true,
      })
      const mod = await import("./platform")
      mod.applyPlatformClasses()

      expect(document.body.classList.contains("platform-ios")).toBe(true)
      expect(document.body.classList.contains("platform-pwa")).toBe(true)
      expect(document.body.classList.contains("platform-mobile")).toBe(true)
      expect(document.body.classList.contains("platform-android")).toBe(false)
    })
  })

  // ===========================================================================
  // isMac detection (includes iOS)
  // ===========================================================================
  describe("getPlatformInfo - isMac detection", () => {
    it("should set isMac=true for macOS", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
        platform: "MacIntel",
        maxTouchPoints: 0,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isMac).toBe(true)
    })

    it("should set isMac=true for iOS (for Cmd key support)", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
        platform: "iPhone",
        maxTouchPoints: 5,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isMac).toBe(true)
      expect(info.isIOS).toBe(true)
    })

    it("should set isMac=false for Windows", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        platform: "Win32",
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isMac).toBe(false)
    })

    it("should set isMac=false for Linux", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
        platform: "Linux x86_64",
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isMac).toBe(false)
    })

    it("should set isMac=false for Android", async () => {
      vi.resetModules()
      mockPlatform({
        userAgent:
          "Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36",
        platform: "Linux armv8l",
        maxTouchPoints: 5,
      })
      const mod = await import("./platform")
      const info = mod.getPlatformInfo()

      expect(info.isMac).toBe(false)
    })
  })

  // ===========================================================================
  // PlatformInfo interface completeness
  // ===========================================================================
  describe("getPlatformInfo - Return type", () => {
    it("should return all expected properties", () => {
      const info = getPlatformInfo()

      expect(info).toHaveProperty("isMobile")
      expect(info).toHaveProperty("isIOS")
      expect(info).toHaveProperty("isAndroid")
      expect(info).toHaveProperty("isMac")
      expect(info).toHaveProperty("isPWA")
      expect(info).toHaveProperty("safeAreaBottom")
    })

    it("should return boolean values for boolean fields", () => {
      const info = getPlatformInfo()

      expect(typeof info.isMobile).toBe("boolean")
      expect(typeof info.isIOS).toBe("boolean")
      expect(typeof info.isAndroid).toBe("boolean")
      expect(typeof info.isMac).toBe("boolean")
      expect(typeof info.isPWA).toBe("boolean")
    })

    it("should return a number for safeAreaBottom", () => {
      const info = getPlatformInfo()

      expect(typeof info.safeAreaBottom).toBe("number")
      expect(info.safeAreaBottom).toBeGreaterThanOrEqual(0)
    })
  })
})
