/**
 * Platform detection utilities
 * Shared functions for detecting platform characteristics outside of React context
 * Uses a singleton cache for performance - platform info doesn't change during a session
 */

export interface PlatformInfo {
  isMobile: boolean
  isIOS: boolean
  isMac: boolean
  isPWA: boolean
  safeAreaBottom: number
}

let cachedPlatformInfo: PlatformInfo | null = null

function isPWAMode(): boolean {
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

  // Mobile detection - simplified and optimized
  const isMobileUserAgent =
    /android|webos|iphone|ipad|ipod|blackberry|iemobile|opera mini/i.test(
      userAgent
    )
  const isMobile = hasTouchScreen && isMobileUserAgent

  // iOS detection - optimized
  const isIOS =
    /iPad|iPhone|iPod/.test(userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)

  // macOS detection (includes iOS for Cmd key support)
  const isMac = navigator.platform.startsWith("Mac") || isIOS

  // PWA detection
  const isPWA = isPWAMode()

  // Safe area bottom detection - for iOS and Android PWA
  // Android PWA also needs safe area insets for navigation bar
  const safeAreaBottom = isIOS || isPWA ? getSafeAreaBottom() : 0

  return {
    isMobile,
    isIOS,
    isMac,
    isPWA,
    safeAreaBottom,
  }
}

export function getPlatformInfo(): PlatformInfo {
  if (!cachedPlatformInfo) {
    cachedPlatformInfo = calculatePlatformInfo()
  }
  return cachedPlatformInfo
}

export function getPlatformString(): "pwa" | "web" {
  return getPlatformInfo().isPWA ? "pwa" : "web"
}
