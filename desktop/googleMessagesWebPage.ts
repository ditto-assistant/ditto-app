import type { WebContents } from "electron"

export type MessagesRequest =
  | { op: "status" }
  | { op: "conversations" }
  | { op: "messages"; id: string; limit: number }

// Serialized into an isolated world. Keep all selectors and helpers local.
// Only inspect the UI, never the application's internal stores or login pages.
async function renderedMessages(request: MessagesRequest) {
  const route = /^\/web\/(?:u\/\d+\/)?conversations(?:\/(\d+))?\/?$/
  const match = route.exec(location.pathname)
  if (location.origin !== "https://messages.google.com" || !match) return null
  const prefix = location.pathname.split("/conversations")[0]
  const lists = document.querySelectorAll(
    "mws-conversations-list, mws-conversation-list"
  )
  if (lists.length !== 1) return null
  const list = lists[0]
  const valid = () =>
    list?.isConnected &&
    location.pathname.split("/conversations")[0] === prefix &&
    route.test(location.pathname) &&
    !document.querySelector('dialog[open], [role="dialog"], mws-welcome')
  if (!list || !valid()) return null
  const rows = new Map<string, HTMLElement>()
  for (const link of list.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const url = new URL(link.href, location.href)
    const id = route.exec(url.pathname)?.[1]
    if (
      !id ||
      url.origin !== location.origin ||
      url.pathname.split("/conversations")[0] !== prefix ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      link.target ||
      link.hasAttribute("download")
    )
      continue
    if (rows.has(id)) return null
    rows.set(id, link)
  }
  if (!rows.size) return null
  if (request.op === "status") return { connected: true }
  if (request.op === "conversations") {
    const items = []
    for (const [id, link] of rows) {
      const title = link
        .querySelector('[data-e2e="conversation-name"], .conversation-name')
        ?.textContent?.trim()
      if (!title) continue
      items.push({
        id,
        title: title.slice(0, 512),
        kind: link.querySelector("mws-group-avatar") ? "group" : "direct",
        archived: false,
        readOnly: true,
      })
    }
    return items.length ? items : null
  }
  if (request.op !== "messages") return null
  const link = rows.get(request.id)
  if (!link || !link.isConnected) return null
  if (match[1] !== request.id) link.click()
  // The router can change before the previous thread disappears. Require
  // independent evidence of the thread on the pane that owns the rows.
  for (let attempt = 0; attempt < 30; attempt++) {
    if (!valid()) return null
    if (route.exec(location.pathname)?.[1] === request.id) {
      const panes = document.querySelectorAll(
        "mws-messages-list, mws-message-list"
      )
      if (panes.length > 1) return null
      const pane = panes[0]
      if (
        pane?.getAttribute("data-conversation-id") === request.id &&
        !pane.matches('[aria-busy="true"]')
      ) {
        const messages = []
        const seen = new Set<string>()
        for (const row of Array.from(
          pane.querySelectorAll("mws-message-wrapper")
        ).slice(-request.limit)) {
          const id = row.getAttribute("data-message-id")
          const content = row.querySelector(
            "mws-text-message-part .text-msg-content"
          )?.textContent
          if (!content) continue
          const date = row.querySelector("time")?.dateTime
          const isSelf = row.classList.contains("outgoing")
          if (
            !id ||
            !/^\d+$/.test(id) ||
            seen.has(id) ||
            !date ||
            !Number.isFinite(Date.parse(date)) ||
            !/(?:Z|[+-]\d\d:\d\d)$/.test(date) ||
            content.length > 65536 ||
            isSelf === row.classList.contains("incoming")
          )
            return null
          seen.add(id)
          messages.push({
            id,
            channelId: request.id,
            content,
            timestamp: new Date(date).toISOString(),
            author: {
              displayName: isSelf
                ? "You"
                : row.querySelector(".sender-name")?.textContent?.trim() ||
                  "Sender",
              isSelf,
            },
            attachments: [],
          })
        }
        if (messages.length) return messages
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
  }
  return null
}

export async function probeMessagesPage(
  contents: WebContents,
  request: MessagesRequest
) {
  const unavailable = () => {
    if (request.op === "status") return { connected: false }
    throw new Error(
      "Couldn’t verify the Google Messages conversation. Refresh and try again."
    )
  }
  try {
    const initial = new URL(contents.getURL())
    if (
      initial.origin !== "https://messages.google.com" ||
      !initial.pathname.startsWith("/web/")
    )
      return unavailable()
    if (
      request.op === "messages" &&
      (!/^\d{1,30}$/.test(request.id) ||
        !Number.isSafeInteger(request.limit) ||
        request.limit < 1 ||
        request.limit > 100)
    )
      return unavailable()
    const frame = contents.mainFrame
    const result = await contents.executeJavaScriptInIsolatedWorld(997, [
      {
        code:
          "(" +
          renderedMessages.toString() +
          ")(" +
          JSON.stringify(request) +
          ")",
      },
    ])
    if (contents.isDestroyed()) return unavailable()
    const finalURL = new URL(contents.getURL())
    if (
      finalURL.pathname.split("/conversations")[0] !==
        initial.pathname.split("/conversations")[0] ||
      (request.op === "messages" &&
        !finalURL.pathname
          .replace(/\/$/, "")
          .endsWith("/conversations/" + request.id)) ||
      (request.op !== "messages" && finalURL.pathname !== initial.pathname) ||
      contents.mainFrame !== frame ||
      finalURL.origin !== initial.origin ||
      !result
    )
      return unavailable()
    return result
  } catch {
    return unavailable()
  }
}
