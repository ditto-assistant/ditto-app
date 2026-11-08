const key = "ditto:home-chat-preview"
type PreviewStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">

/** Home chat is the default. Keep an explicit opt-out through login in this tab. */
export function resolveHomeChatPreview(
  search: string,
  storage?: PreviewStorage
): boolean {
  const choice = new URLSearchParams(search).get("homeChat")
  try {
    if (choice === "0") {
      storage?.setItem(key, "0")
      return false
    }
    if (choice === "1") {
      storage?.setItem(key, "1")
      return true
    }
    return storage?.getItem(key) !== "0"
  } catch {
    return choice !== "0"
  }
}

function initialPreview(): boolean {
  if (typeof window === "undefined") return true
  try {
    return resolveHomeChatPreview(window.location.search, window.sessionStorage)
  } catch {
    return resolveHomeChatPreview(window.location.search)
  }
}

export const homeChatPreviewEnabled = initialPreview()

// DITTO-2146/2541 baseline preview marker: comment only, no behaviour change.
