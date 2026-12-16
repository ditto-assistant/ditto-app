import { dialog, type WebContents } from "electron"
import { probeMessagesPage } from "./googleMessagesWebPage"

type Action = {
  op: "stage" | "click" | "check" | "clear"
  path: string
  title: string
  text: string
  previous?: string[]
}

// Runs synchronously in the connector's isolated world. Revalidate the
// selected chat and the entire draft again in the same task as the click.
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
    const last = rows.at(-1)
    const id = last?.getAttribute("msg-id")
    if (
      !field.textContent &&
      id &&
      /^[\w=-]{1,256}$/.test(id) &&
      !action.previous?.includes(id) &&
      last?.matches('[is-outgoing="true"]') &&
      last.querySelector("mws-text-message-part .text-msg-content")
        ?.textContent === action.text &&
      !last.querySelector('[role="alert"],.failed,.error')
    )
      return { id }
    return null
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
  const set = (value: string) => {
    field.textContent = value
    field.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: value,
      })
    )
  }
  if (action.op === "stage") {
    if (field.textContent || field.querySelector(":not(br)")) return null
    set(action.text)
    return { staged: field.textContent === action.text }
  }
  if (field.textContent !== action.text) return null
  if (action.op === "clear") {
    set("")
    return null
  }
  if (action.op !== "click") return null
  const buttons = Array.from(
    form.querySelectorAll<HTMLButtonElement>(
      "mws-message-send-button button.send-button"
    )
  ).filter((el) => el.getClientRects().length)
  const button = buttons[0]
  if (
    buttons.length !== 1 ||
    button.disabled ||
    button.getAttribute("aria-disabled") === "true" ||
    !button.getClientRects().length
  )
    return null
  const previous = rows.map((row) => row.getAttribute("msg-id")!)
  button.click()
  return { previous }
}

export async function sendWebText(
  contents: WebContents,
  id: string,
  text: string,
  verify: () => void,
  beforeSend: () => void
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
  const check = () => {
    verify()
    if (contents.mainFrame !== frame || contents.getURL() !== url.href)
      throw new Error("Google Messages conversation changed.")
  }
  const result = await dialog.showMessageBox({
    type: "question",
    title: "Ditto • Google Messages",
    message: "Send a Google Message to " + title + "?",
    detail: text,
    buttons: ["Cancel", "Send"],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  })
  if (result.response !== 1) throw new Error("Google Messages send cancelled.")
  const run = (op: Action["op"], previous?: string[]) => {
    check()
    const action: Action = { op, path: url.pathname, title, text, previous }
    const code = "(" + composer.toString() + ")(" + JSON.stringify(action) + ")"
    if (op === "click") beforeSend()
    return contents.executeJavaScriptInIsolatedWorld(997, [{ code }])
  }
  let staged = false
  let attempted = false
  try {
    if (!(await run("stage"))?.staged) throw new Error()
    staged = true
    await new Promise((resolve) => setTimeout(resolve, 200))
    const pending = run("click")
    attempted = true
    const clicked = await pending
    if (!clicked?.previous) {
      attempted = false
      throw new Error()
    }
    for (let n = 0; n < 30; n++) {
      await new Promise((resolve) => setTimeout(resolve, 200))
      const ack = await run("check", clicked.previous)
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
        : "Message not sent. Check the selected chat and any existing draft."
    )
  }
}
