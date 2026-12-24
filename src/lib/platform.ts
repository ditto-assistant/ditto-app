/**
 * Platform detection utilities
 * Shared functions for detecting platform characteristics outside of React context
 * Uses a singleton cache for performance - platform info doesn't change during a session
 */

import { Capacitor } from "@capacitor/core"

export type DittoPlatform = "android" | "ios" | "desktop" | "pwa" | "web"

/**
 * Returns true when running as a native iOS or Android app (from App Store / Play Store).
 * Returns false for web and PWA.
 */
export function isNativePlatform(): boolean {
  return Capacitor.isNativePlatform()
}

export function isNativeIOSPlatform(): boolean {
  return isNativePlatform() && Capacitor.getPlatform() === "ios"
}

export function isNativeAndroidPlatform(): boolean {
  return isNativePlatform() && Capacitor.getPlatform() === "android"
}

/**
 * Whether this build may sell credits for crypto (Pay with TAO): the web
 * app, the PWA and the Electron desktop app. Never the native iOS or
 * Android store builds, whose purchases stay with the store's billing.
 */
export function isCryptoPurchaseSurface(): boolean {
  return !isNativePlatform()
}

interface PlatformInfo {
  isMobile: boolean
  isTablet: boolean
  isIOS: boolean
  isAndroid: boolean
  isMac: boolean
  isSafari: boolean
  isPWA: boolean
  isDesktopApp: boolean
  safeAreaBottom: number
  /** Modifier key label for display: "⌘" on Mac/iOS, "Ctrl+" elsewhere */
  modKey: string
}

let cachedPlatformInfo: PlatformInfo | null = null

export function isDesktopApp(): boolean {
  return (
    typeof window !== "undefined" &&
    window.dittoDesktop?.platform === "electron"
  )
}

function isPWAMode(): boolean {
  if (isDesktopApp()) return false
  return (
    (window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: fullscreen)").matches ||
      ("standalone" in window.navigator &&
        (window.navigator as { standalone?: boolean }).standalone)) ??
    false
  )
}

function getSafeAreaBottom(): number {
  const testEl = document.createElement("div")
  testEl.style.position = "fixed"
  testEl.style.bottom = "0"
  testEl.style.paddingBottom = "env(safe-area-inset-bottom)"
  document.body.appendChild(testEl)

  const computedStyle = window.getComputedStyle(testEl)
  const paddingBottom = parseInt(computedStyle.paddingBottom) || 0

  document.body.removeChild(testEl)

  return paddingBottom
}

function calculatePlatformInfo(): PlatformInfo {
  const userAgent = navigator.userAgent
  const hasTouchScreen = navigator.maxTouchPoints > 0

  // Safari includes both Version/<version> and Safari/<version>. Chromium and
  // other iOS browsers may include a Safari token, so exclude their markers.
  const isSafari =
    /Version\/[\d.]+.*Safari\//i.test(userAgent) &&
    !/(Chrome|Chromium|CriOS|FxiOS|Edg|EdgiOS|OPR|OPiOS|Android)/i.test(
      userAgent
    )

  // Mobile detection - simplified and optimized
  const isMobileUserAgent =
    /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini/i.test(
      userAgent
    )
  const isMobile = hasTouchScreen && isMobileUserAgent

  // iOS detection - optimized
  const isIPadOSDesktopUA =
    navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1
  const isIOS = /iPad|iPhone|iPod/.test(userAgent) || isIPadOSDesktopUA

  // Android detection
  const isAndroid = /android/i.test(userAgent)

  const isTablet =
    hasTouchScreen &&
    (/ipad|tablet|playbook|silk/i.test(userAgent) ||
      isIPadOSDesktopUA ||
      (isAndroid && !/mobile/i.test(userAgent)))

  // macOS detection (includes iOS for Cmd key support)
  const isMac = navigator.platform.startsWith("Mac") || isIOS

  // PWA detection
  const isPWA = isPWAMode()

  // Safe area bottom detection - for iOS and Android PWA
  // Android PWA also needs safe area insets for navigation bar
  const safeAreaBottom = isIOS || isPWA ? getSafeAreaBottom() : 0

  return {
    isMobile,
    isTablet,
    isIOS,
    isAndroid,
    isMac,
    isSafari,
    isPWA,
    isDesktopApp: isDesktopApp(),
    safeAreaBottom,
    modKey: isMac ? "⌘" : "Ctrl+",
  }
}

export function getPlatformInfo(): PlatformInfo {
  if (!cachedPlatformInfo) {
    cachedPlatformInfo = calculatePlatformInfo()
  }
  return cachedPlatformInfo
}

export function getPlatformString(): DittoPlatform {
  if (isDesktopApp()) return "desktop"
  if (isNativePlatform()) {
    const nativePlatform = Capacitor.getPlatform()
    if (nativePlatform === "android" || nativePlatform === "ios") {
      return nativePlatform
    }
  }
  return getPlatformInfo().isPWA ? "pwa" : "web"
}

/**
 * Apply platform-specific classes to the document body
 * This enables CSS to target different platforms with different viewport units
 * - iOS: uses dvh (dynamic viewport height) which adjusts for keyboard
 * - Android: uses vh which works better for Android PWA
 */
export function applyPlatformClasses(): void {
  const { isIOS, isAndroid, isPWA, isMobile } = getPlatformInfo()
  const isNative = isNativePlatform()
  const body = document.body

  // Remove any existing platform classes first
  body.classList.remove(
    "platform-ios",
    "platform-android",
    "platform-native",
    "platform-pwa",
    "platform-mobile",
    "platform-desktop-app"
  )

  if (isDesktopApp()) body.classList.add("platform-desktop-app")

  if (isNative) {
    body.classList.add("platform-native")
  }
  if (isIOS) {
    body.classList.add("platform-ios")
  }
  if (isAndroid) {
    body.classList.add("platform-android")
  }
  if (isPWA) {
    body.classList.add("platform-pwa")
  }
  if (isMobile) {
    body.classList.add("platform-mobile")
  }
}
