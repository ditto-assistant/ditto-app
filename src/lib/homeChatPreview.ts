const key = "ditto:home-chat-preview"
type PreviewStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">

/** Keep the explicit opt-in through login redirects and reloads in this tab. */
export function resolveHomeChatPreview(
  search: string,
  storage?: PreviewStorage
): boolean {
  const choice = new URLSearchParams(search).get("homeChat")
  try {
    if (choice === "0") {
      storage?.removeItem(key)
      return false
    }
    if (choice === "1") {
      storage?.setItem(key, "1")
      return true
    }
    return storage?.getItem(key) === "1"
  } catch {
    return choice === "1"
  }
}

function initialPreview(): boolean {
  if (typeof window === "undefined") return false
  try {
    return resolveHomeChatPreview(window.location.search, window.sessionStorage)
  } catch {
    return resolveHomeChatPreview(window.location.search)
  }
}

export const homeChatPreviewEnabled = initialPreview()
