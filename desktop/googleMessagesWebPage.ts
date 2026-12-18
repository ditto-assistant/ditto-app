import type { WebContents } from "electron"

export type MessagesRequest =
  | { op: "status" }
  | { op: "conversations" }
  | { op: "select"; id: string }
  | { op: "messages"; id: string; limit: number }

// Serialized into an isolated world. Keep all selectors and helpers local.
// Only inspect the UI, never the application's internal stores or login pages.
async function renderedMessages(request: MessagesRequest) {
  const route = /^\/web\/(?:u\/\d+\/)?conversations(?:\/([\w=-]{1,256}))?\/?$/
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
    if (!link.querySelector(".conversation-name")) continue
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
        pairingMethod: "web",
        readOnly: false,
      })
    }
    return items.length ? items : null
  }
  if (request.op !== "messages" && request.op !== "select") return null
  const link = rows.get(request.id)
  if (!link || !link.isConnected) return null
  if (match[1] !== request.id) return { navigate: true }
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
        pane &&
        (pane.hasAttribute("data-conversation-id")
          ? pane.getAttribute("data-conversation-id") === request.id
          : link.isConnected &&
            link.matches('a.selected[aria-selected="true"]') &&
            list.querySelectorAll('a[aria-selected="true"]').length === 1 &&
            new URL((link as HTMLAnchorElement).href).pathname ===
              location.pathname) &&
        !pane.matches('[aria-busy="true"]')
      ) {
        if (request.op === "select") {
          const title = link
            .querySelector(".conversation-name")
            ?.textContent?.trim()
          return title && title.length <= 512 ? [{ title }] : null
        }
        const messages = []
        const seen = new Set<string>()
        for (const row of Array.from(
          pane.querySelectorAll("mws-message-wrapper")
        ).slice(-request.limit)) {
          const id =
            row.getAttribute("msg-id") ?? row.getAttribute("data-message-id")
          const content = row.querySelector(
            "mws-text-message-part .text-msg-content"
          )?.textContent
          if (!content) continue
          const date = row.querySelector("time")?.dateTime
          const direction = row.getAttribute("is-outgoing")
          const isSelf =
            direction === null
              ? row.classList.contains("outgoing")
              : direction === "true"
          if (
            !id ||
            !/^[\w=-]{1,256}$/.test(id) ||
            seen.has(id) ||
            (date &&
              (!Number.isFinite(Date.parse(date)) ||
                !/(?:Z|[+-]\d\d:\d\d)$/.test(date))) ||
            content.length > 65536 ||
            (direction === null
              ? isSelf === row.classList.contains("incoming")
              : !["true", "false"].includes(direction) ||
                isSelf !== row.classList.contains("outgoing"))
          )
            return null
          seen.add(id)
          messages.push({
            id,
            channelId: request.id,
            content,
            timestamp: date ? new Date(date).toISOString() : "",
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
    const thread = request.op === "messages" || request.op === "select"
    if (
      initial.origin !== "https://messages.google.com" ||
      !initial.pathname.startsWith("/web/")
    )
      return unavailable()
    if (
      thread &&
      (!/^[\w=-]{1,256}$/.test(request.id) ||
        (request.op === "messages" &&
          (!Number.isSafeInteger(request.limit) ||
            request.limit < 1 ||
            request.limit > 100)))
    )
      return unavailable()
    let frame = contents.mainFrame
    const inspect = () =>
      contents.executeJavaScriptInIsolatedWorld(997, [
        {
          code:
            "(" +
            renderedMessages.toString() +
            ")(" +
            JSON.stringify(request) +
            ")",
        },
      ])
    let result = await inspect()
    if (thread && result?.navigate === true) {
      // Google does not identify its message pane. A full document load
      // discards any previous rows before trusting the selected sidebar link.
      if (
        contents.isDestroyed() ||
        contents.mainFrame !== frame ||
        contents.getURL() !== initial.href
      )
        return unavailable()
      const base =
        /^(\/web\/(?:u\/\d+\/)?conversations)(?:\/[\w=-]{1,256})?\/?$/.exec(
          initial.pathname
        )
      if (!base) return unavailable()
      const path = base[1] + "/" + request.id
      await contents.loadURL(initial.origin + path)
      frame = contents.mainFrame
      for (let attempt = 0; attempt < 40; attempt++) {
        const current = new URL(contents.getURL())
        if (
          current.origin !== initial.origin ||
          current.pathname !== path ||
          contents.mainFrame !== frame
        )
          return unavailable()
        result = await inspect()
        if (result) break
        await new Promise((resolve) => setTimeout(resolve, 150))
      }
    }
    if (contents.isDestroyed() || (thread && !Array.isArray(result)))
      return unavailable()
    const finalURL = new URL(contents.getURL())
    if (
      finalURL.pathname.split("/conversations")[0] !==
        initial.pathname.split("/conversations")[0] ||
      (thread &&
        !finalURL.pathname
          .replace(/\/$/, "")
          .endsWith("/conversations/" + request.id)) ||
      (!thread && finalURL.pathname !== initial.pathname) ||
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
