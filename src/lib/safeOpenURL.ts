const DEFAULT_SAFE_OPEN_PROTOCOLS = new Set(["http:", "https:"])

export type SafeOpenURLOptions = {
  allowBlob?: boolean
}

export const safeExternalOpenURL = (
  value: string | URL,
  options: SafeOpenURLOptions = {}
) => {
  if (typeof window === "undefined") return ""
  try {
    const url = new URL(String(value), window.location.href)
    if (DEFAULT_SAFE_OPEN_PROTOCOLS.has(url.protocol)) return url.href
    if (options.allowBlob && url.protocol === "blob:") return url.href
    return ""
  } catch {
    return ""
  }
}

export const openSafeExternalURL = (
  value: string | URL,
  target = "_blank",
  features = "noopener,noreferrer",
  options: SafeOpenURLOptions = {}
) => {
  const safeURL = safeExternalOpenURL(value, options)
  if (!safeURL) return null
  return window.open(safeURL, target, features)
}
