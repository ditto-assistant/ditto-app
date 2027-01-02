import {
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
} from "@solidjs/testing-library"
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

    // Native Tab traversal starts at the opener before the portal unmounts.
    for (const shiftKey of [false, true]) {
      fireEvent.contextMenu(target, { clientX: 80, clientY: 90 })
      flush()
      const tabMenu = screen.getByRole("menu")
      tabMenu.focus()
      expect(fireEvent.keyDown(tabMenu, { key: "Tab", shiftKey })).toBe(true)
      expect(document.activeElement).toBe(target)
      flush()
      expect(screen.queryByRole("menu")).not.toBeInTheDocument()
    }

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
                  kind: "item",
                  id: "new-chat",
                  label: "New chat",
                  onSelect: vi.fn(),
                },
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

    // End highlights submenu trigger, ArrowRight expands it and moves highlight to "Work".
    fireEvent.keyDown(menuEl, { key: "End" })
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

    // A stationary pointer clicks the trigger without a new pointermove after keyboard navigation.
    const move = screen.getByRole("menuitem", { name: "Move to…" })
    fireEvent.pointerMove(move)
    fireEvent.keyDown(menuEl, { key: "ArrowRight" })
    flush()
    expect(screen.getByRole("menuitem", { name: "Work" })).toHaveAttribute(
      "data-active",
      "true"
    )
    fireEvent.click(move)
    flush()
    expect(screen.queryByRole("menuitem", { name: "Work" })).toBeNull()
    expect(menuEl).toHaveAttribute("aria-activedescendant", move.id)
    fireEvent.keyDown(menuEl, { key: "Enter" })
    flush()
    expect(move).toHaveAttribute("aria-expanded", "true")
    fireEvent.click(move)
    flush()
    fireEvent.click(move)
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

  it.each(["Enter", " "])(
    "requires a fresh, unmodified %j press to confirm deletion",
    (key) => {
      const onDelete = vi.fn()
      function Harness() {
        const menu = useContextMenu()
        return (
          <button
            type="button"
            onContextMenu={(event) =>
              menu.openFromEvent(event, [
                {
                  kind: "item",
                  id: "delete",
                  label: "Delete",
                  confirm: { label: "Confirm delete?" },
                  onSelect: onDelete,
                },
              ])
            }
          >
            Row
          </button>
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
      fireEvent.contextMenu(screen.getByRole("button", { name: "Row" }))
      flush()
      const menu = screen.getByRole("menu")
      fireEvent.keyDown(menu, { key })
      flush()
      for (const init of [
        { isComposing: true },
        { keyCode: 229 },
        { ctrlKey: true },
        { altKey: true },
        { metaKey: true },
        { shiftKey: true },
      ]) {
        expect(fireEvent.keyDown(menu, { key, ...init })).toBe(true)
        const button = screen.getByRole("menuitem", { name: "Confirm delete?" })
        expect(fireEvent.keyDown(button, { key, ...init })).toBe(false)
        flush()
        expect(onDelete).not.toHaveBeenCalled()
      }
      expect(fireEvent.keyDown(menu, { key, repeat: true })).toBe(false)
      flush()
      expect(onDelete).not.toHaveBeenCalled()
      expect(
        screen.getByRole("menuitem", { name: "Confirm delete?" })
      ).toBeVisible()
      fireEvent.keyUp(menu, { key })
      fireEvent.keyDown(menu, { key })
      flush()
      expect(onDelete).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole("menu")).not.toBeInTheDocument()
    }
  )

  it("does not confirm on the second click of a double-click", () => {
    const onDelete = vi.fn()
    function Harness() {
      const menu = useContextMenu()
      return (
        <button
          type="button"
          onContextMenu={(event) =>
            menu.openFromEvent(event, [
              {
                kind: "item",
                id: "delete",
                label: "Delete",
                confirm: { label: "Confirm delete?" },
                onSelect: onDelete,
              },
            ])
          }
        >
          Row
        </button>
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
    fireEvent.contextMenu(screen.getByRole("button", { name: "Row" }))
    flush()
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }), {
      detail: 1,
    })
    flush()
    const confirm = screen.getByRole("menuitem", { name: "Confirm delete?" })
    fireEvent.click(confirm, { detail: 2 })
    flush()
    expect(onDelete).not.toHaveBeenCalled()
    expect(confirm).toBeVisible()

    const later = createEvent.click(confirm, { detail: 1 })
    Object.defineProperty(later, "timeStamp", { value: later.timeStamp + 600 })
    fireEvent(confirm, later)
    flush()
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole("menu")).not.toBeInTheDocument()
  })

  it("supports inline two-step confirmation with timeout, Escape disarm, and second-click execution", async () => {
    vi.useFakeTimers()
    try {
      const onDelete = vi.fn()
      const onCopy = vi.fn()

      function ConfirmHarness() {
        const ctx = useContextMenu()
        return (
          <button
            type="button"
            data-testid="confirm-trigger"
            onContextMenu={(event) =>
              ctx.openFromEvent(
                event,
                [
                  {
                    kind: "item",
                    id: "copy",
                    label: "Copy",
                    onSelect: onCopy,
                  },
                  {
                    kind: "item",
                    id: "delete",
                    label: "Delete",
                    danger: true,
                    confirm: { label: "Confirm delete?" },
                    onSelect: onDelete,
                  },
                ],
                { ariaLabel: "Row actions" }
              )
            }
          >
            Row
          </button>
        )
      }

      render(() => (
        <AppTranslationProvider>
          <ContextMenuProvider>
            <ConfirmHarness />
          </ContextMenuProvider>
        </AppTranslationProvider>
      ))
      flush()

      const trigger = screen.getByTestId("confirm-trigger")
      fireEvent.contextMenu(trigger, { clientX: 80, clientY: 90 })
      flush()

      // First click arms in place without closing the menu or executing.
      const deleteItem = screen.getByRole("menuitem", { name: "Delete" })
      fireEvent.click(deleteItem)
      flush()

      expect(onDelete).not.toHaveBeenCalled()
      const menuEl = screen.getByRole("menu", { name: "Row actions" })
      expect(menuEl).toBeVisible()
      const armedItem = screen.getByRole("menuitem", {
        name: "Confirm delete?",
      })
      expect(armedItem).toHaveAttribute("data-confirming", "true")
      expect(
        armedItem.querySelector(".ditto-context-menu__confirm-check")
      ).not.toBeNull()
      // Live status region stays outside role="menu" (valid ARIA children) and announces the prompt.
      const statusEl = screen.getByTestId("ditto-context-menu-status")
      expect(menuEl.contains(statusEl)).toBe(false)
      expect(statusEl).toHaveTextContent("Confirm delete?")

      // First Escape disarms without closing the menu; second Escape closes.
      fireEvent.keyDown(menuEl, { key: "Escape" })
      flush()
      expect(screen.getByRole("menu", { name: "Row actions" })).toBeVisible()
      expect(
        screen.getByRole("menuitem", { name: "Delete" })
      ).not.toHaveAttribute("data-confirming")
      expect(statusEl).toHaveTextContent("")

      // Timeout automatically disarms after 3000ms.
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }))
      flush()
      expect(
        screen.getByRole("menuitem", { name: "Confirm delete?" })
      ).toHaveAttribute("data-confirming", "true")
      vi.advanceTimersByTime(3_000)
      flush()
      expect(
        screen.getByRole("menuitem", { name: "Delete" })
      ).not.toHaveAttribute("data-confirming")
      expect(onDelete).not.toHaveBeenCalled()

      // Second click while armed executes onSelect and closes the menu.
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }))
      flush()
      fireEvent.click(screen.getByRole("menuitem", { name: "Confirm delete?" }))
      flush()
      expect(onDelete).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole("menu")).not.toBeInTheDocument()

      // Keyboard navigation away from an armed item disarms it cleanly.
      fireEvent.contextMenu(trigger, { clientX: 80, clientY: 90 })
      flush()
      const reopened = screen.getByRole("menu", { name: "Row actions" })
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }))
      flush()
      expect(
        screen.getByRole("menuitem", { name: "Confirm delete?" })
      ).toHaveAttribute("data-confirming", "true")
      fireEvent.keyDown(reopened, { key: "ArrowUp" })
      flush()
      expect(
        screen.getByRole("menuitem", { name: "Delete" })
      ).not.toHaveAttribute("data-confirming")
      fireEvent.keyDown(reopened, { key: "Enter" })
      flush()
      expect(onCopy).toHaveBeenCalledTimes(1)
      expect(onDelete).toHaveBeenCalledTimes(1)

      // Hovering another enabled item disarms the armed item.
      fireEvent.contextMenu(trigger, { clientX: 80, clientY: 90 })
      flush()
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }))
      flush()
      expect(
        screen.getByRole("menuitem", { name: "Confirm delete?" })
      ).toHaveAttribute("data-confirming", "true")
      fireEvent.pointerMove(screen.getByRole("menuitem", { name: "Copy" }))
      flush()
      expect(
        screen.getByRole("menuitem", { name: "Delete" })
      ).not.toHaveAttribute("data-confirming")

      // A pointer press started before timeout expiry still confirms if
      // the timeout ticks before pointerup/click completes (even across
      // microtasks between pointerup and click).
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }))
      flush()
      const armedForHold = screen.getByRole("menuitem", {
        name: "Confirm delete?",
      })
      fireEvent.pointerDown(armedForHold)
      vi.advanceTimersByTime(3_500)
      flush()
      expect(armedForHold).toHaveAttribute("data-confirming", "true")
      fireEvent.pointerUp(armedForHold)
      await Promise.resolve()
      flush()
      expect(armedForHold).toHaveAttribute("data-confirming", "true")
      fireEvent.click(armedForHold)
      flush()
      expect(onDelete).toHaveBeenCalledTimes(2)
      expect(screen.queryByRole("menu")).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  describe("first arrow key after opening", () => {
    function renderAnchoredMenu() {
      function Harness() {
        const menu = useContextMenu()
        return (
          <button
            type="button"
            onClick={(event) =>
              menu.openFromAnchor(event.currentTarget, [
                { kind: "item", id: "copy", label: "Copy", onSelect() {} },
                { kind: "item", id: "mute", label: "Mute", onSelect() {} },
                {
                  kind: "item",
                  id: "archive",
                  label: "Archive",
                  onSelect() {},
                },
              ])
            }
          >
            Actions
          </button>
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
      const trigger = screen.getByRole("button", { name: "Actions" })
      trigger.focus()
      fireEvent.click(trigger)
      flush()
    }

    // Keys go to whatever has focus, as they do in a browser.
    const pressArrowUp = () => {
      fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" })
      flush()
    }

    it("reaches the menu before the next animation frame", () => {
      const raf = vi
        .spyOn(window, "requestAnimationFrame")
        .mockImplementation(() => 1)
      try {
        renderAnchoredMenu()
        pressArrowUp()
        expect(
          screen.getByRole("menuitem", { name: "Archive" })
        ).toHaveAttribute("data-active", "true")
      } finally {
        raf.mockRestore()
      }
    })

    it("starts from the end when the menu opened under a resting mouse", () => {
      renderAnchoredMenu()
      const muteItem = screen.getByRole("menuitem", { name: "Mute" })
      fireEvent.pointerEnter(muteItem)
      flush()
      expect(muteItem).not.toHaveAttribute("data-active")

      pressArrowUp()
      expect(screen.getByRole("menuitem", { name: "Archive" })).toHaveAttribute(
        "data-active",
        "true"
      )

      fireEvent.pointerMove(muteItem)
      flush()
      expect(muteItem).toHaveAttribute("data-active", "true")
    })
  })
})

describe("scrolling while a menu is open", () => {
  afterEach(cleanup)

  function Trigger() {
    const contextMenu = useContextMenu()
    const entries: ContextMenuEntry[] = [
      { kind: "item", id: "a", label: "All chats", onSelect: () => {} },
    ]
    return (
      <>
        <div data-testid="chat">A reply is streaming here</div>
        <div data-testid="sidebar">
          <button
            type="button"
            onContextMenu={(event) => contextMenu.openFromEvent(event, entries)}
            onClick={(event) =>
              contextMenu.openFromAnchor(event.currentTarget, entries)
            }
          >
            Research agent
          </button>
        </div>
      </>
    )
  }

  it.each(["contextmenu", "click"] as const)(
    "stays open while another area scrolls, and closes when its own does (%s)",
    async (open) => {
      render(() => (
        <AppTranslationProvider>
          <ContextMenuProvider>
            <Trigger />
          </ContextMenuProvider>
        </AppTranslationProvider>
      ))
      flush()
      const trigger = screen.getByRole("button", { name: "Research agent" })
      if (open === "click") fireEvent.click(trigger)
      else fireEvent.contextMenu(trigger)
      flush()
      await screen.findByRole("menuitem", { name: "All chats" })

      fireEvent.scroll(screen.getByTestId("chat"))
      flush()
      expect(
        screen.getByRole("menuitem", { name: "All chats" })
      ).toBeInTheDocument()

      fireEvent.scroll(screen.getByTestId("sidebar"))
      flush()
      expect(screen.queryByRole("menuitem", { name: "All chats" })).toBeNull()
    }
  )
})
