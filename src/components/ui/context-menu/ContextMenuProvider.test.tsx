import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AppTranslationProvider } from "@/i18n"
import {
  clampContextMenuPosition,
  type ContextMenuEntry,
  ContextMenuProvider,
  normalizeContextMenuEntries,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "./index"

describe("clampContextMenuPosition", () => {
  it("keeps coordinates as-is when menu fits down-right", () => {
    expect(
      clampContextMenuPosition(
        { x: 100, y: 120 },
        { width: 200, height: 180 },
        { width: 1280, height: 800 }
      )
    ).toEqual({ x: 100, y: 120 })
  })

  it("flips horizontally and vertically when near bottom-right corner", () => {
    expect(
      clampContextMenuPosition(
        { x: 1250, y: 780 },
        { width: 200, height: 180 },
        { width: 1280, height: 800 }
      )
    ).toEqual({ x: 1050, y: 600 })
  })

  it("clamps inside viewport margins when menu is wider than space on either side", () => {
    expect(
      clampContextMenuPosition(
        { x: 50, y: 40 },
        { width: 300, height: 260 },
        { width: 320, height: 280 }
      )
    ).toEqual({ x: 8, y: 8 })
  })
})

describe("normalizeContextMenuEntries", () => {
  it("strips leading, trailing, post-header, and duplicate separators", () => {
    const noop = () => {}
    const entries: ContextMenuEntry[] = [
      { kind: "separator" },
      { kind: "header", label: "Header" },
      { kind: "separator" },
      { kind: "item", id: "a", label: "A", onSelect: noop },
      { kind: "separator" },
      { kind: "separator" },
      { kind: "item", id: "b", label: "B", onSelect: noop },
      { kind: "separator" },
    ]
    const normalized = normalizeContextMenuEntries(entries)
    expect(normalized.map((entry) => entry.kind)).toEqual([
      "header",
      "item",
      "separator",
      "item",
    ])
  })

  it("drops empty submenus and normalizes submenu children", () => {
    const noop = () => {}
    const entries: ContextMenuEntry[] = [
      { kind: "item", id: "a", label: "A", onSelect: noop },
      {
        kind: "submenu",
        id: "empty",
        label: "Empty",
        items: [{ kind: "separator" }],
      },
      {
        kind: "submenu",
        id: "move",
        label: "Move to…",
        items: [
          { kind: "separator" },
          { kind: "item", id: "work", label: "Work", onSelect: noop },
          { kind: "separator" },
        ],
      },
    ]
    const normalized = normalizeContextMenuEntries(entries)
    expect(normalized).toHaveLength(2)
    expect(normalized[1]?.kind).toBe("submenu")
    if (normalized[1]?.kind === "submenu") {
      expect(normalized[1].items.map((child) => child.kind)).toEqual(["item"])
    }
  })
})

describe("shouldAllowNativeContextMenu", () => {
  afterEach(() => {
    window.getSelection()?.removeAllRanges()
    document.body.innerHTML = ""
  })

  it("allows native menu on Shift+Right-Click", () => {
    const button = document.createElement("button")
    document.body.appendChild(button)
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      shiftKey: true,
    })
    Object.defineProperty(event, "target", { value: button })
    expect(shouldAllowNativeContextMenu(event)).toBe(true)
  })

  it("allows native menu inside inputs, textareas, and contenteditable elements", () => {
    for (const el of [
      document.createElement("input"),
      document.createElement("textarea"),
      Object.assign(document.createElement("div"), {
        contentEditable: "true",
      }),
    ]) {
      document.body.appendChild(el)
      const event = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
      })
      Object.defineProperty(event, "target", { value: el })
      expect(shouldAllowNativeContextMenu(event)).toBe(true)
    }
  })

  it("allows native menu when selection intersects the target, but not on unrelated controls", () => {
    const p = document.createElement("p")
    p.textContent = "Selectable message text"
    const sidebarBtn = document.createElement("button")
    sidebarBtn.textContent = "Slack"
    document.body.appendChild(p)
    document.body.appendChild(sidebarBtn)

    const range = document.createRange()
    range.selectNodeContents(p)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)

    const onSelected = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    })
    Object.defineProperty(onSelected, "target", { value: p })
    expect(shouldAllowNativeContextMenu(onSelected)).toBe(true)

    const onUnrelated = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    })
    Object.defineProperty(onUnrelated, "target", { value: sidebarBtn })
    expect(shouldAllowNativeContextMenu(onUnrelated)).toBe(false)
  })

  it("intercepts ordinary right-click on a regular button", () => {
    const button = document.createElement("button")
    document.body.appendChild(button)
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    })
    Object.defineProperty(event, "target", { value: button })
    expect(shouldAllowNativeContextMenu(event)).toBe(false)
  })
})

describe("ContextMenuProvider", () => {
  beforeEach(() => {
    window.getSelection()?.removeAllRanges()
  })

  afterEach(() => {
    cleanup()
  })

  it("opens on right-click, supports keyboard navigation, Enter activation, and Escape dismissal", () => {
    const onFirst = vi.fn()
    const onThird = vi.fn()

    function Harness() {
      const menu = useContextMenu()
      return (
        <div>
          <button
            type="button"
            data-testid="target-btn"
            onContextMenu={(event) =>
              menu.openFromEvent(
                event,
                [
                  { kind: "header", label: "Slack", subtitle: "4 unread" },
                  {
                    kind: "item",
                    id: "mark-read",
                    label: "Mark all read",
                    onSelect: onFirst,
                  },
                  {
                    kind: "item",
                    id: "disabled-item",
                    label: "Disabled action",
                    disabled: true,
                    onSelect: vi.fn(),
                  },
                  { kind: "separator" },
                  {
                    kind: "item",
                    id: "delete-item",
                    label: "Archive",
                    danger: true,
                    onSelect: onThird,
                  },
                ],
                { ariaLabel: "Slack actions" }
              )
            }
          >
            Slack
          </button>
          <input data-testid="composer-input" />
        </div>
      )
    }

    render(() => (
      <AppTranslationProvider>
        <ContextMenuProvider>
          <Harness />
        </ContextMenuProvider>
      </AppTranslationProvider>
    ))
    flush()

    const target = screen.getByTestId("target-btn")
    fireEvent.contextMenu(target, { clientX: 80, clientY: 90 })
    flush()

    const menuEl = screen.getByRole("menu", { name: "Slack actions" })
    expect(menuEl).toBeInTheDocument()
    expect(document.getElementById("toast-root")?.contains(menuEl)).toBe(true)

    // ArrowDown highlights first enabled item ("Mark all read"), next ArrowDown skips disabled item to "Archive".
    fireEvent.keyDown(menuEl, { key: "ArrowDown" })
    flush()
    expect(
      menuEl.querySelector('[data-context-menu-item="mark-read"]')
    ).toHaveAttribute("data-active", "true")

    fireEvent.keyDown(menuEl, { key: "ArrowDown" })
    flush()
    expect(
      menuEl.querySelector('[data-context-menu-item="delete-item"]')
    ).toHaveAttribute("data-active", "true")

    // Home jumps back to first enabled item; Enter runs it and closes menu.
    fireEvent.keyDown(menuEl, { key: "Home" })
    flush()
    fireEvent.keyDown(menuEl, { key: "Enter" })
    flush()
    expect(onFirst).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()

    // Reopen and dismiss with Escape; focus restores to trigger button.
    fireEvent.contextMenu(target, { clientX: 80, clientY: 90 })
    flush()
    const reopened = screen.getByRole("menu", { name: "Slack actions" })
    fireEvent.keyDown(reopened, { key: "Escape" })
    flush()
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()
    expect(document.activeElement).toBe(target)

    // Reopen and dismiss on outside pointerdown; focus restores to trigger button.
    fireEvent.contextMenu(target, { clientX: 80, clientY: 90 })
    flush()
    const outsideMenu = screen.getByRole("menu")
    outsideMenu.focus()
    expect(document.activeElement).toBe(outsideMenu)
    fireEvent.pointerDown(document.body)
    flush()
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()
    expect(document.activeElement).toBe(target)

    // Shift+Right-Click does not open the custom menu (preserves native browser menu).
    const shiftEvent = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      shiftKey: true,
    })
    target.dispatchEvent(shiftEvent)
    flush()
    expect(shiftEvent.defaultPrevented).toBe(false)
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()
  })

  it("supports inline submenus via keyboard and pointer, and openFromAnchor toggling", () => {
    const onMoveWork = vi.fn()
    let anchorBtn!: HTMLButtonElement

    function SubmenuHarness() {
      const menu = useContextMenu()
      return (
        <button
          ref={(el) => {
            anchorBtn = el
          }}
          type="button"
          data-testid="anchor-trigger"
          aria-expanded={menu.isOpenFor(anchorBtn) ? "true" : "false"}
          onClick={(event) =>
            menu.openFromAnchor(
              event.currentTarget,
              [
                {
                  kind: "submenu",
                  id: "move-to",
                  label: "Move to…",
                  items: [
                    {
                      kind: "item",
                      id: "work",
                      label: "Work",
                      onSelect: onMoveWork,
                    },
                  ],
                },
              ],
              { ariaLabel: "Agent actions" }
            )
          }
        >
          More
        </button>
      )
    }

    render(() => (
      <AppTranslationProvider>
        <ContextMenuProvider>
          <SubmenuHarness />
        </ContextMenuProvider>
      </AppTranslationProvider>
    ))
    flush()

    const trigger = screen.getByTestId("anchor-trigger")
    fireEvent.click(trigger)
    flush()

    const menuEl = screen.getByRole("menu", { name: "Agent actions" })
    expect(menuEl).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "Work" })).toBeNull()

    // ArrowDown highlights submenu trigger, ArrowRight expands it and moves highlight to "Work".
    fireEvent.keyDown(menuEl, { key: "ArrowDown" })
    flush()
    fireEvent.keyDown(menuEl, { key: "ArrowRight" })
    flush()
    const workItem = screen.getByRole("menuitem", { name: "Work" })
    expect(workItem).toHaveAttribute("data-active", "true")

    // ArrowLeft collapses back to the submenu trigger.
    fireEvent.keyDown(menuEl, { key: "ArrowLeft" })
    flush()
    expect(screen.queryByRole("menuitem", { name: "Work" })).toBeNull()

    // Re-expand via ArrowRight; Escape collapses the submenu first instead of closing the menu.
    fireEvent.keyDown(menuEl, { key: "ArrowRight" })
    flush()
    expect(screen.getByRole("menuitem", { name: "Work" })).toHaveAttribute(
      "data-active",
      "true"
    )
    fireEvent.keyDown(menuEl, { key: "Escape" })
    flush()
    expect(screen.getByRole("menu", { name: "Agent actions" })).toBeVisible()
    expect(screen.queryByRole("menuitem", { name: "Work" })).toBeNull()
    expect(screen.getByRole("menuitem", { name: "Move to…" })).toHaveAttribute(
      "data-active",
      "true"
    )

    // Clicking the submenu trigger expands it, and clicking "Work" runs the callback and closes.
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to…" }))
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Work" }))
    flush()
    expect(onMoveWork).toHaveBeenCalledOnce()
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()

    // Clicking the anchor trigger opens, and clicking it a second time toggles closed.
    fireEvent.click(trigger)
    flush()
    expect(screen.getByRole("menu", { name: "Agent actions" })).toBeVisible()
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)
    flush()
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()
  })

  it("still dismisses generic openAt menus with an anchorElement when clicking the anchor", () => {
    const onSelect = vi.fn()
    let openMenu!: () => void

    function Harness() {
      const ctx = useContextMenu()
      let anchorEl: HTMLButtonElement | undefined
      openMenu = () => {
        ctx.openAt(
          { x: 40, y: 40 },
          [{ kind: "item", id: "copy", label: "Copy", onSelect }],
          {
            ariaLabel: "Generic anchored menu",
            anchorElement: anchorEl ?? null,
          }
        )
      }
      return (
        <button ref={anchorEl} type="button">
          Anchor
        </button>
      )
    }

    render(() => (
      <ContextMenuProvider>
        <Harness />
      </ContextMenuProvider>
    ))

    openMenu()
    flush()
    expect(
      screen.getByRole("menu", { name: "Generic anchored menu" })
    ).toBeVisible()

    // Pointer-down on the anchor dismisses a generic openAt menu (unlike openFromAnchor).
    fireEvent.pointerDown(screen.getByRole("button", { name: "Anchor" }))
    flush()
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()
  })
})
