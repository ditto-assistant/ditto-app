"use strict"

const os = require("node:os")

function macOSVersionFromDarwin(release) {
  const major = Number.parseInt(String(release || "").split(".")[0], 10)
  if (!Number.isFinite(major) || major < 20) return "15.0.0"
  // Darwin 20 -> macOS 11, Darwin 21 -> macOS 12, ..., Darwin 24 -> macOS 15, Darwin 25 -> macOS 26
  const macMajor = major >= 25 ? major + 1 : major - 9
  return `${macMajor}.0.0`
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

/**
 * Collects the user's real OS/locale/timezone browser environment metadata from
 * Ditto Desktop without including any Electron/Ditto product tokens in the
 * User-Agent string.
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
    platformVersion = macOSVersionFromDarwin(release)
    // Chrome on both Intel and Apple Silicon macOS reports MacIntel in UA/navigator.platform.
    navigatorPlatform = "MacIntel"
    uaOS = "Macintosh; Intel Mac OS X 10_15_7"
  } else if (nodePlatform === "win32") {
    platform = "Windows"
    const build = Number.parseInt(String(release).split(".")[2] || "0", 10)
    platformVersion =
      build >= 26100
        ? "15.0.0"
        : build >= 22621
          ? "14.0.0"
          : build >= 22000
            ? "13.0.0"
            : "10.0.0"
    navigatorPlatform = "Win32"
    uaOS = "Windows NT 10.0; Win64; x64"
  }

  const arch = nodeArch === "arm64" || nodeArch === "arm" ? "arm" : "x86"
  const bitness = nodeArch === "ia32" || nodeArch === "arm" ? "32" : "64"

  const userAgent =
    overrides.userAgent ||
    `Mozilla/5.0 (${uaOS}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeFrozen} Safari/537.36`

  return {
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
  }
}

module.exports = {
  collectBrowserEnvironment,
  buildAcceptLanguage,
  macOSVersionFromDarwin,
}
