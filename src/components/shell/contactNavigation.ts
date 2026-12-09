export type ContactResourceTab = "chats" | "files" | "images" | "workflows"
const KEY = "ditto-contact-navigation"

export function readContactNavigation(
  scope: string
): { contactId: string; tab: ContactResourceTab } | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null")
    if (saved?.scope !== scope || typeof saved.contactId !== "string")
      return null
    if (!["chats", "files", "images", "workflows"].includes(saved.tab))
      return null
    return { contactId: saved.contactId, tab: saved.tab }
  } catch {
    return null
  }
}

export function saveContactNavigation(
  scope: string,
  contactId: string | null,
  tab: ContactResourceTab
): void {
  try {
    if (contactId)
      sessionStorage.setItem(KEY, JSON.stringify({ scope, contactId, tab }))
    else sessionStorage.removeItem(KEY)
  } catch {
    // Storage may be unavailable; in-memory navigation remains usable.
  }
}
