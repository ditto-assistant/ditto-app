"use strict"

const { execFile } = require("node:child_process")
const os = require("node:os")

let cachedMacOSVersion = null
let macOSVersionProbeStarted = false

function macOSVersionFromDarwin(release) {
  const major = Number.parseInt(String(release || "").split(".")[0], 10)
  if (!Number.isFinite(major) || major < 20) return "15.0.0"
  // Darwin 20 -> macOS 11, Darwin 21 -> macOS 12, ..., Darwin 24 -> macOS 15, Darwin 25 -> macOS 26
  const macMajor = major >= 25 ? major + 1 : major - 9
  return `${macMajor}.0.0`
}

function normalizeVersionTriplet(raw) {
  const clean = String(raw || "").trim()
  if (!/^\d+(?:\.\d+){0,2}$/.test(clean)) return ""
  const parts = clean.split(".")
  while (parts.length < 3) parts.push("0")
  return parts.slice(0, 3).join(".")
}

function detectMacOSVersion(release) {
  if (cachedMacOSVersion) {
    return cachedMacOSVersion
  }
  if (process.platform === "darwin" && !macOSVersionProbeStarted) {
    macOSVersionProbeStarted = true
    // Probe asynchronously so the Electron main process is never blocked;
    // return the Darwin-derived fallback immediately and pick up the exact
    // sw_vers triplet on subsequent refreshes/reconnects.
    try {
      execFile(
        "/usr/bin/sw_vers",
        ["-productVersion"],
        { encoding: "utf8", timeout: 1500 },
        (error, out) => {
          if (!error) {
            const parsed = normalizeVersionTriplet(out)
            if (parsed) cachedMacOSVersion = parsed
          }
        }
      )
    } catch {
      // Ignore probe launch errors and keep Darwin-derived fallback.
    }
  }
  return macOSVersionFromDarwin(release)
}

function buildAcceptLanguage(locale, preferredLanguages) {
  const seen = new Set()
  const ordered = []
  const push = (tag) => {
    const clean = String(tag || "").trim().replace(/_/g, "-")
    if (!clean || clean.length > 32) return
    const key = clean.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    ordered.push(clean)
  }
  push(locale)
  if (Array.isArray(preferredLanguages)) {
    for (const lang of preferredLanguages) push(lang)
  }
  if (ordered.length === 0) push("en-US")
  const primary = ordered[0]
  if (primary.includes("-")) {
    const base = primary.split("-")[0]
    push(base)
    const baseIndex = ordered.findIndex(
      (tag) => tag.toLowerCase() === base.toLowerCase()
    )
    if (baseIndex > 1) ordered.splice(1, 0, ordered.splice(baseIndex, 1)[0])
  }
  return ordered
    .slice(0, 4)
    .map((tag, idx) => (idx === 0 ? tag : `${tag};q=${Math.max(0.1, 1 - idx * 0.1).toFixed(1)}`))
    .join(",")
}

function clampInt(val, min, max) {
  const n = Number(val)
  if (!Number.isFinite(n)) return 0
  const r = Math.round(n)
  if (r < min || r > max) return 0
  return r
}

function clampFloat(val, min, max) {
  const n = Number(val)
  if (!Number.isFinite(n) || n < min || n > max) return 0
  return Math.round(n * 100) / 100
}

function quantizeDeviceMemoryGB(totalBytes) {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return 8
  const gb = totalBytes / (1024 * 1024 * 1024)
  // Match Chromium's coarse navigator.deviceMemory bucket cap (max 8 in spec).
  const buckets = [0.25, 0.5, 1, 2, 4, 8]
  let best = 8
  for (const b of buckets) {
    if (gb <= b * 1.15) {
      best = b
      break
    }
  }
  return best
}

function defaultWebGLForPlatform(platform, arch) {
  if (platform === "macOS") {
    if (arch === "arm") {
      return {
        webglVendor: "Google Inc. (Apple)",
        webglRenderer:
          "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)",
      }
    }
    return {
      webglVendor: "Google Inc. (Intel)",
      webglRenderer: "ANGLE (Intel, Intel(R) Iris(R) Plus Graphics, OpenGL 4.1)",
    }
  }
  if (platform === "Windows") {
    if (arch === "arm") {
      return {
        webglVendor: "Google Inc. (Qualcomm)",
        webglRenderer:
          "ANGLE (Qualcomm, Qualcomm(R) Adreno(TM) GPU Direct3D11 vs_5_0 ps_5_0, D3D11)",
      }
    }
    return {
      webglVendor: "Google Inc. (Intel)",
      webglRenderer:
        "ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)",
    }
  }
  return {
    webglVendor: "Google Inc. (Mesa)",
    webglRenderer:
      "ANGLE (Intel, Mesa Intel(R) UHD Graphics 630 (CFL GT2), OpenGL 4.6)",
  }
}

/**
 * Collects the user's real OS/locale/timezone/hardware browser environment
 * metadata from Ditto Desktop without including any Electron/Ditto product
 * tokens in the User-Agent string.
 */
function collectBrowserEnvironment(overrides = {}) {
  const nodePlatform = overrides.nodePlatform || process.platform
  const release = overrides.release || os.release()
  const nodeArch = overrides.arch || process.arch
  const chromeRaw = String(overrides.chromeVersion || process.versions?.chrome || "136.0.0.0")
  const chromeMajor = (chromeRaw.match(/^(\d+)/) || [])[1] || "136"
  const chromeFrozen = `${chromeMajor}.0.0.0`

  const intlOpts = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions()
    } catch {
      return {}
    }
  })()

  const locale = String(overrides.locale || intlOpts.locale || "en-US").replace(/_/g, "-")
  const acceptLanguage =
    overrides.acceptLanguage || buildAcceptLanguage(locale, overrides.preferredLanguages)
  const timezone = String(overrides.timezone || intlOpts.timeZone || "UTC")

  let platform = "Linux"
  let platformVersion = ""
  let navigatorPlatform = nodeArch === "arm64" ? "Linux aarch64" : "Linux x86_64"
  let uaOS = "X11; Linux x86_64"
  if (nodePlatform === "darwin") {
    platform = "macOS"
    platformVersion =
      overrides.platformVersion ||
      (overrides.nodePlatform || overrides.release
        ? macOSVersionFromDarwin(release)
        : detectMacOSVersion(release))
    // Chrome on both Intel and Apple Silicon macOS reports MacIntel in UA/navigator.platform.
    navigatorPlatform = "MacIntel"
    uaOS = "Macintosh; Intel Mac OS X 10_15_7"
  } else if (nodePlatform === "win32") {
    platform = "Windows"
    const build = Number.parseInt(String(release).split(".")[2] || "0", 10)
    platformVersion =
      overrides.platformVersion ||
      (build >= 26100
        ? "15.0.0"
        : build >= 22631
          ? "14.0.0"
          : build >= 22000
            ? "13.0.0"
            : "10.0.0")
    navigatorPlatform = "Win32"
    uaOS = "Windows NT 10.0; Win64; x64"
  }

  const arch = nodeArch === "arm64" || nodeArch === "arm" ? "arm" : "x86"
  const bitness = nodeArch === "ia32" || nodeArch === "arm" ? "32" : "64"

  const userAgent =
    overrides.userAgent ||
    `Mozilla/5.0 (${uaOS}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeFrozen} Safari/537.36`

  const cpuCount = (() => {
    if (overrides.hardwareConcurrency !== undefined) {
      return clampInt(overrides.hardwareConcurrency, 1, 128)
    }
    try {
      return clampInt(os.cpus()?.length, 1, 128)
    } catch {
      return 0
    }
  })()

  const deviceMemory =
    overrides.deviceMemory !== undefined
      ? clampFloat(overrides.deviceMemory, 0.25, 64)
      : quantizeDeviceMemoryGB(
          typeof os.totalmem === "function" ? os.totalmem() : 0
        )

  const screenWidth = clampInt(overrides.screenWidth, 800, 7680)
  const screenHeight = clampInt(overrides.screenHeight, 600, 4320)
  const availWidth = clampInt(overrides.availWidth, 800, 7680)
  const availHeight = clampInt(overrides.availHeight, 500, 4320)
  const devicePixelRatio = clampFloat(overrides.devicePixelRatio, 0.5, 4)
  const colorDepth = clampInt(overrides.colorDepth, 16, 48)
  const maxTouchPoints =
    overrides.maxTouchPoints !== undefined
      ? clampInt(overrides.maxTouchPoints, 0, 20)
      : 0

  const defaultGL = defaultWebGLForPlatform(platform, arch)
  const webglVendor = String(overrides.webglVendor || defaultGL.webglVendor).trim()
  const webglRenderer = String(overrides.webglRenderer || defaultGL.webglRenderer).trim()

  const env = {
    userAgent,
    platform,
    platformVersion,
    navigatorPlatform,
    arch,
    bitness,
    mobile: false,
    locale,
    acceptLanguage,
    timezone,
    maxTouchPoints,
  }
  if (screenWidth > 0) env.screenWidth = screenWidth
  if (screenHeight > 0) env.screenHeight = screenHeight
  if (availWidth > 0) env.availWidth = availWidth
  if (availHeight > 0) env.availHeight = availHeight
  if (devicePixelRatio > 0) env.devicePixelRatio = devicePixelRatio
  if (colorDepth > 0) env.colorDepth = colorDepth
  if (cpuCount > 0) env.hardwareConcurrency = cpuCount
  if (deviceMemory > 0) env.deviceMemory = deviceMemory
  if (webglVendor) env.webglVendor = webglVendor
  if (webglRenderer) env.webglRenderer = webglRenderer
  return env
}

module.exports = {
  collectBrowserEnvironment,
  buildAcceptLanguage,
  macOSVersionFromDarwin,
  normalizeVersionTriplet,
  quantizeDeviceMemoryGB,
}
