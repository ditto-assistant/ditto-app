import { registerDelegatedRoot, unregisterDelegatedRoot } from "@solidjs/web"

// Adopt the mounted conversation instead of starting a second app session.
// The opener continues to own the signals, query subscriptions and draft.
export function detachBrowserChat(main: HTMLElement, restore: () => void) {
  const resize = window.dittoDesktop?.localBrowser?.dockChatSize
  if (!resize || !main.parentElement) return
  const popup = window.open("about:blank", "ditto-browser-chat", "popup")
  if (!popup) return
  const anchor = document.createComment("browser chat")
  main.before(anchor)
  const doc = popup.document
  const stage = doc.createElement("div")
  const shell = doc.createElement("div")
  shell.className = "studio-shell product-shell"
  stage.className = "shell-stage"
  shell.append(stage)
  doc.body.append(shell)
  doc.title = "Ditto Chat"
  doc.documentElement.dataset.browserChat = "true"
  const syncTheme = () => {
    for (const el of [document.documentElement, document.body]) {
      const dest = el === document.body ? doc.body : doc.documentElement
      for (const attr of Array.from(dest.attributes)) {
        if (attr.name !== "data-browser-chat" && !el.hasAttribute(attr.name))
          dest.removeAttribute(attr.name)
      }
      for (const attr of Array.from(el.attributes))
        dest.setAttribute(attr.name, attr.value)
    }
  }
  syncTheme()
  const observer = new MutationObserver(syncTheme)
  observer.observe(document.documentElement, { attributes: true })
  observer.observe(document.body, { attributes: true })
  const styles = new MutationObserver(copyStyles)
  function copyStyles() {
    for (const style of document.querySelectorAll(
      'style, link[rel="stylesheet"]'
    )) {
      if (copied.has(style)) continue
      copied.add(style)
      doc.head.append(style.cloneNode(true))
    }
  }
  const copied = new WeakSet<Element>()
  copyStyles()
  styles.observe(document.head, { childList: true })
  stage.append(main)
  registerDelegatedRoot(stage)
  let closed = false
  function close() {
    if (closed) return
    closed = true
    window.removeEventListener("pagehide", close)
    observer.disconnect()
    styles.disconnect()
    unregisterDelegatedRoot(stage)
    anchor.replaceWith(main)
    restore()
    if (!popup?.closed) popup?.close()
  }
  window.addEventListener("pagehide", close, { once: true })
  popup.addEventListener("pagehide", close, { once: true })
  return {
    close,
    update(mini: boolean) {
      stage.dataset.floating = mini ? "mini" : "open"
      void resize(mini).then((result) => {
        if (!result.ok) close()
      }, close)
    },
  }
}
