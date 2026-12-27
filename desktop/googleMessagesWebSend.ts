import { dialog, type WebContents } from "electron"
import { probeMessagesPage } from "./googleMessagesWebPage"

type Action = {
  op: "stage" | "submit" | "ready" | "check" | "clear"
  id: string
  path: string
  title: string
  text: string
  previous?: string[]
}

// Runs synchronously in the connector's isolated world. Revalidate the
// selected chat and the entire draft before submitting or presenting the draft.
function composer(action: Action) {
  if (
    location.origin !== "https://messages.google.com" ||
    location.pathname !== action.path ||
    document.querySelector('[role="dialog"],dialog[open],mws-welcome')
  )
    return null
  const selected = document.querySelectorAll<HTMLAnchorElement>(
    'mws-conversations-list a[aria-selected="true"]'
  )
  const link = selected[0]
  if (
    selected.length !== 1 ||
    !link.classList.contains("selected") ||
    new URL(link.href).origin !== location.origin ||
    new URL(link.href).pathname !== location.pathname ||
    link.querySelector(".conversation-name")?.textContent?.trim() !==
      action.title
  )
    return null
  const panes = document.querySelectorAll("mws-messages-list")
  const composers = document.querySelectorAll("mws-message-compose")
  if (
    panes.length !== 1 ||
    (panes[0].hasAttribute("data-conversation-id") &&
      panes[0].getAttribute("data-conversation-id") !== action.id) ||
    composers.length !== 1 ||
    panes[0].matches('[aria-busy="true"]')
  )
    return null
  const form = composers[0]
  const fields = form.querySelectorAll<HTMLElement>(
    'mws-autosize-textarea [contenteditable="true"][role="textbox"]'
  )
  const field = fields[0]
  if (
    fields.length !== 1 ||
    field.getAttribute("aria-disabled") === "true" ||
    !field.getClientRects().length
  )
    return null
  const rows = Array.from(
    panes[0].querySelectorAll("mws-message-wrapper[msg-id]")
  )
  if (action.op === "check") {
    if (field.textContent || !action.previous) return null
    // Only accept rows appended after our pre-handoff boundary. An incoming
    // reply can arrive before our first poll, or history can be prepended.
    const boundary = action.previous.at(-1)
    if (!boundary) return null
    const index = rows.findIndex(
      (row) => row.getAttribute("msg-id") === boundary
    )
    if (index < 0) return null
    const matches = rows
      .slice(index + 1)
      .filter(
        (row) =>
          row.matches('[is-outgoing="true"]') &&
          row.querySelector("mws-text-message-part .text-msg-content")
            ?.textContent === action.text
      )
    const row = matches[0]
    const id = row?.getAttribute("msg-id")
    const blocked =
      '[role="alert"],[aria-busy="true"],.pending,.sending,.failed,.error'
    if (
      matches.length !== 1 ||
      !id ||
      !/^[\w=-]{1,256}$/.test(id) ||
      action.previous.includes(id) ||
      row.matches(blocked) ||
      row.querySelector(blocked)
    )
      return null
    return { id }
  }
  if (
    action.op !== "clear" &&
    Array.from(form.querySelectorAll("*")).some(
      (el) =>
        el.localName.startsWith("mws-") &&
        ![
          "mws-message-compose-picker-buttons",
          "mws-icon",
          "mws-picker-wrapper",
          "mws-autosize-textarea",
          "mws-message-send-button",
        ].includes(el.localName)
    )
  )
    return null
  if (
    action.op !== "clear" &&
    form.querySelector(
      'img,video,audio,[class*="attachment-preview"],[class*="reply-preview"],mws-message-part-router,mws-reply-preview,mws-attachment,mws-attachment-preview,mws-link-preview'
    )
  )
    return null
  if (action.op === "stage") {
    if (field.textContent || field.querySelector(":not(br)")) return null
    // Use Chromium's editor so the page receives a real editing operation.
    field.focus({ preventScroll: true })
    if (
      document.activeElement !== field ||
      field.textContent ||
      !field.isConnected
    )
      return null
    const selection = document.getSelection()
    if (!selection) return null
    selection.collapse(field, 0)
    if (!document.execCommand("insertText", false, action.text)) return null
    return { staged: field.textContent === action.text }
  }
  if (field.textContent !== action.text) return null
  if (action.op === "clear") {
    field.textContent = ""
    field.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "deleteContentBackward",
      })
    )
    return null
  }
  if (action.op !== "ready" && action.op !== "submit") return null
  const buttons = Array.from(
    form.querySelectorAll<HTMLButtonElement>(
      "mws-message-send-button button.send-button"
    )
  ).filter((candidate) => {
    // Google can render two copies. Layout alone doesn't mean a button
    // is usable. Require exactly one enabled, unobstructed target.
    if (
      !candidate.getClientRects().length ||
      candidate.matches(":disabled") ||
      candidate.closest(
        '[aria-disabled="true"],[aria-hidden="true"],[hidden],[inert]'
      )
    )
      return false
    const rect = candidate.getBoundingClientRect()
    return candidate.contains(
      document.elementFromPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2
      )
    )
  })
  if (buttons.length !== 1) return null
  const button = buttons[0]
  const previous = rows.map((row) => row.getAttribute("msg-id")!)
  if (!previous.at(-1)) return null
  if (action.op === "submit") {
    if (!action.previous || previous.at(-1) !== action.previous.at(-1))
      return null
    button.click()
    return { submitted: true }
  }
  return { previous }
}

export async function sendWebText(
  contents: WebContents,
  id: string,
  text: string,
  verify: () => void,
  beforeSend: () => void,
  inDitto = false
) {
  if (
    !text.trim() ||
    text.length > 4000 ||
    /[\r\u202a-\u202e\u2066-\u2069]/.test(text) ||
    text.includes(String.fromCharCode(0))
  )
    throw new Error("Unsupported Google Messages text.")
  verify()
  const selected = await probeMessagesPage(contents, { op: "select", id })
  verify()
  const title = selected?.[0]?.title
  if (!title || /[\r\n\u202a-\u202e\u2066-\u2069]/.test(title))
    throw new Error("Couldn’t verify the recipient.")
  const frame = contents.mainFrame
  const url = new URL(contents.getURL())
  if (url.pathname.replace(/\/$/, "").split("/").at(-1) !== id)
    throw new Error("Google Messages conversation changed.")
  const check = () => {
    verify()
    if (contents.mainFrame !== frame || contents.getURL() !== url.href)
      throw new Error("Google Messages conversation changed.")
  }
  if (!inDitto) {
    const result = await dialog.showMessageBox({
      type: "question",
      title: "Ditto • Google Messages",
      message: "Review a draft for " + title + " in Google Messages?",
      detail:
        text +
        "\n\nCheck the recipient and press Send in Google Messages to finish.",
      buttons: ["Cancel", "Review draft"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
    if (result.response !== 1)
      throw new Error("Google Messages send cancelled.")
  }
  const run = (op: Action["op"], previous?: string[]) => {
    check()
    const action: Action = { op, id, path: url.pathname, title, text, previous }
    const code = "(" + composer.toString() + ")(" + JSON.stringify(action) + ")"
    return contents.executeJavaScriptInIsolatedWorld(997, [{ code }])
  }
  let rejection =
    "Message not sent. Check the selected chat and any existing draft."
  let staged = false
  let attempted = false
  try {
    if (!(await run("stage"))?.staged) throw new Error()
    staged = true
    rejection =
      "Message not sent. Google Messages did not show a single available Send button and a recent message."
    let previous: string[] | undefined
    for (let n = 0; n < 10; n++) {
      await new Promise((resolve) => setTimeout(resolve, 200))
      previous = (await run("ready"))?.previous
      if (previous) break
    }
    if (!previous) throw new Error()
    check()
    rejection = "Message not sent. The chat or sending permission changed."
    beforeSend()
    attempted = true
    if (inDitto) {
      const result = await run("submit", previous)
      // Only an explicit pre-click rejection proves we can undo our draft.
      if (result === null) attempted = false
      if (result?.submitted !== true) throw new Error()
    }
    for (let n = 0; n < (inDitto ? 40 : 600); n++) {
      await new Promise((resolve) => setTimeout(resolve, 200))
      const ack = await run("check", previous)
      check()
      if (ack?.id)
        return {
          id: ack.id,
          channelId: id,
          content: text,
          timestamp: "",
          author: { displayName: "You", isSelf: true },
          attachments: [],
        }
    }
    throw new Error()
  } catch {
    if (staged && !attempted) {
      try {
        await run("clear")
      } catch {
        /* Never edit a changed chat. */
      }
    }
    throw new Error(
      attempted
        ? "Send status unknown. Check Google Messages before retrying."
        : rejection
    )
  }
}
