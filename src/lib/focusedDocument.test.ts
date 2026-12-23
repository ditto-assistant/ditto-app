import { afterEach, describe, expect, it } from "vitest"
import { containFocusedDocument } from "./focusedDocument"
import { getTopDrawerPortalRoot } from "./topDrawer"

const disposers: Array<() => void> = []
const elements: HTMLElement[] = []

const mount = () => {
  const app = document.createElement("div")
  app.innerHTML = `
    <header><button>App navigation</button></header>
    <section class="files">
      <button class="opener">Open document</button>
      <div class="preview" tabindex="-1">
        <button class="first">Back to files</button>
        <button hidden>Hidden action</button>
        <button disabled>Disabled action</button>
        <div hidden><button>Hidden descendant</button></div>
        <button class="middle">Share</button>
        <button class="last">Last action</button>
      </div>
    </section>
    <div class="already-hidden" aria-hidden="true">Already hidden</div>`
  document.body.append(app)
  elements.push(app)
  const root = app.querySelector<HTMLElement>(".preview")!
  const opener = app.querySelector<HTMLButtonElement>(".opener")!
  const scope = app.querySelector<HTMLElement>(".files")!
  opener.focus()
  const release = containFocusedDocument(root, opener, scope)
  let released = false
  const dispose = () => {
    if (released) return
    released = true
    release()
  }
  disposers.push(dispose)
  return {
    app,
    root,
    opener,
    scope,
    dispose,
    first: root.querySelector<HTMLButtonElement>(".first")!,
    middle: root.querySelector<HTMLButtonElement>(".middle")!,
    last: root.querySelector<HTMLButtonElement>(".last")!,
  }
}

const tab = (element: HTMLElement, shiftKey = false) => {
  const event = new KeyboardEvent("keydown", {
    key: "Tab",
    shiftKey,
    bubbles: true,
    cancelable: true,
  })
  element.dispatchEvent(event)
  return event
}

afterEach(async () => {
  disposers.splice(0).forEach((dispose) => dispose())
  elements.splice(0).forEach((element) => element.remove())
  document.getElementById("toast-root")?.remove()
  document.getElementById("v2-top-drawer-root")?.remove()
  await Promise.resolve()
})

describe("focused document accessibility", () => {
  it("hides the surrounding app from assistive technology without making it inert", async () => {
    const { app, root, dispose } = mount()
    await Promise.resolve()
    expect(app.querySelector("header")).toHaveAttribute("aria-hidden", "true")
    expect(root.closest('[aria-hidden="true"]')).toBeNull()
    expect(app.querySelector("[inert]")).toBeNull()
    expect(app).not.toHaveAttribute("inert")
    dispose()
    expect(app.querySelector("header")).not.toHaveAttribute("aria-hidden")
    expect(app.querySelector(".already-hidden")).toHaveAttribute(
      "aria-hidden",
      "true"
    )
  })

  it("wraps Tab and Shift+Tab while ignoring hidden and disabled controls", () => {
    const { root, first, middle, last } = mount()
    last.focus()
    expect(tab(last).defaultPrevented).toBe(true)
    expect(first).toHaveFocus()
    expect(tab(first, true).defaultPrevented).toBe(true)
    expect(last).toHaveFocus()
    middle.focus()
    expect(tab(middle).defaultPrevented).toBe(false)
    root.focus()
    expect(tab(root).defaultPrevented).toBe(true)
    expect(first).toHaveFocus()
    root.focus()
    expect(tab(root, true).defaultPrevented).toBe(true)
    expect(last).toHaveFocus()
  })

  it("lets existing portaled menus and dialogs manage their own Tab behavior", async () => {
    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    modalRoot.innerHTML = "<button>Dialog control</button>"
    document.body.append(modalRoot)
    elements.push(modalRoot)
    mount()
    await Promise.resolve()
    const overlayRoot = document.getElementById("toast-root")!
    const menuButton = document.createElement("button")
    menuButton.textContent = "Menu item"
    overlayRoot.append(menuButton)
    const dialogButton = modalRoot.querySelector("button")!
    for (const button of [menuButton, dialogButton]) {
      expect(button.closest('[aria-hidden="true"]')).toBeNull()
      button.focus()
      expect(tab(button).defaultPrevented).toBe(false)
      expect(button).toHaveFocus()
    }
  })

  it("keeps an existing top drawer root reachable for the next dialog", async () => {
    // An earlier dialog or notification created the root; it outlives them.
    const drawerRoot = getTopDrawerPortalRoot()
    const { app } = mount()
    await Promise.resolve()
    expect(app.querySelector("header")).toHaveAttribute("aria-hidden", "true")
    expect(drawerRoot).not.toHaveAttribute("aria-hidden")
    const dialogButton = document.createElement("button")
    dialogButton.textContent = "Save and leave"
    drawerRoot.append(dialogButton)
    await Promise.resolve()
    expect(dialogButton.closest('[aria-hidden="true"]')).toBeNull()
  })

  it("waits for the initial attachment and DOM transfer before hiding the background", async () => {
    const { app, root, scope } = mount()
    const nextParent = document.createElement("div")
    scope.append(nextParent)
    // Match a surface moving the preview after its component effect has run.
    root.remove()
    nextParent.append(root)
    await Promise.resolve()
    await Promise.resolve()
    expect(root.closest('[aria-hidden="true"]')).toBeNull()
    expect(app.querySelector("header")).toHaveAttribute("aria-hidden", "true")
  })

  it("keeps the document exposed when its branch moves after isolation starts", async () => {
    const { app, root, scope } = mount()
    await Promise.resolve()
    const placeholder = document.createElement("span")
    root.replaceWith(placeholder)
    placeholder.replaceWith(root)
    // Include a later surface DOM transfer, after the first observer delivery.
    await Promise.resolve()
    const nextParent = document.createElement("div")
    scope.append(nextParent)
    nextParent.append(root)
    await Promise.resolve()
    expect(root.closest('[aria-hidden="true"]')).toBeNull()
    expect(app.querySelector("header")).toHaveAttribute("aria-hidden", "true")
  })

  it("cancels pending isolation if the preview closes before attachment settles", async () => {
    const { app, root, dispose } = mount()
    root.remove()
    dispose()
    await Promise.resolve()
    expect(app.querySelector("header")).not.toHaveAttribute("aria-hidden")
  })

  it("respects a nested tool's handled Tab and confines an inline Share dialog", () => {
    const { root, first, last } = mount()
    last.focus()
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    })
    event.preventDefault()
    last.dispatchEvent(event)
    expect(last).toHaveFocus()
    const dialog = document.createElement("section")
    dialog.setAttribute("role", "dialog")
    dialog.setAttribute("aria-modal", "true")
    dialog.innerHTML =
      '<button class="start">Done</button><button class="end">Private</button>'
    root.append(dialog)
    first.focus()
    tab(first)
    expect(dialog.querySelector(".start")).toHaveFocus()
    const end = dialog.querySelector<HTMLButtonElement>(".end")!
    end.focus()
    tab(end)
    expect(dialog.querySelector(".start")).toHaveFocus()
  })

  it("restores focus to the opener after close, but not when returning inline", async () => {
    const { root, opener, first, dispose } = mount()
    first.focus()
    dispose()
    await Promise.resolve()
    expect(first).toHaveFocus()
    const release = containFocusedDocument(root, opener, root.parentElement)
    root.remove()
    release()
    await Promise.resolve()
    expect(opener).toHaveFocus()
  })

  it("restores focus inside Files when its original row was replaced", async () => {
    const { root, opener, scope, dispose } = mount()
    opener.remove()
    const replacement = document.createElement("button")
    replacement.textContent = "Reopened file list"
    scope.prepend(replacement)
    root.remove()
    dispose()
    await Promise.resolve()
    expect(replacement).toHaveFocus()
  })

  it("skips automatic close focus restoration when the owner manages return focus", async () => {
    const app = document.createElement("div")
    app.innerHTML = `
      <section class="files">
        <button class="first-tabbable">Filter</button>
        <button class="opener">Open note1220.md</button>
        <div class="preview" tabindex="-1">
          <button class="close">Close</button>
        </div>
      </section>`
    document.body.append(app)
    elements.push(app)
    const root = app.querySelector<HTMLElement>(".preview")!
    const opener = app.querySelector<HTMLButtonElement>(".opener")!
    const scope = app.querySelector<HTMLElement>(".files")!
    opener.focus()
    const release = containFocusedDocument(root, opener, scope, {
      restoreFocusOnClose: false,
    })
    opener.remove()
    root.remove()
    release()
    await Promise.resolve()
    expect(document.activeElement).toBe(document.body)
  })
})
