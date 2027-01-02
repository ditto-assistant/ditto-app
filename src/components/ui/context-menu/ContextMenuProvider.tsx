import {
  type Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
  useContext,
} from "solid-js"
import { Portal } from "@solidjs/web"
import type { JSX } from "@solidjs/web"
import { Check, ChevronRight } from "@/components/shell/AppIcons"
import { INLINE_ACTION_CONFIRM_TIMEOUT_MS } from "@/hooks/useInlineActionConfirm"
import { msg, useT } from "@/i18n"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { type ClickMark, isSecondClick, markClick } from "@/lib/doubleClick"
import { isComposingKey } from "@/lib/isComposingKey"
import { scheduleRestoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { cn } from "@/lib/utils"
import { shouldAllowNativeContextMenu } from "./guard"
import { clampContextMenuPosition } from "./position"
import type {
  ContextMenuEntry,
  ContextMenuItemEntry,
  ContextMenuOpenOptions,
  ContextMenuPoint,
  ContextMenuSubmenuChildEntry,
  ContextMenuSubmenuEntry,
} from "./types"
import "./context-menu.css"

type OpenMenuState = {
  id: number
  point: ContextMenuPoint
  entries: ContextMenuEntry[]
  ariaLabel?: string
  returnFocusTo: HTMLElement | null
  anchorElement: HTMLElement | null
  /** What the menu was opened on; it moves when a scroller around it does. */
  origin: Element | null
  toggleOnAnchorClick: boolean
}

type FocusableMenuTarget =
  | {
      kind: "item"
      key: string
      entry: ContextMenuItemEntry
      parentSubmenuId?: string
    }
  | {
      kind: "submenu"
      key: string
      entry: ContextMenuSubmenuEntry
    }

export type ContextMenuController = {
  isOpen: Accessor<boolean>
  isOpenFor: (anchor: HTMLElement | null) => boolean
  openAt: (
    point: ContextMenuPoint,
    entries: readonly ContextMenuEntry[],
    options?: ContextMenuOpenOptions
  ) => void
  openFromEvent: (
    event: MouseEvent,
    entries: readonly ContextMenuEntry[],
    options?: ContextMenuOpenOptions
  ) => boolean
  openFromAnchor: (
    anchor: HTMLElement,
    entries: readonly ContextMenuEntry[],
    options?: ContextMenuOpenOptions
  ) => boolean
  close: (options?: { restoreFocus?: boolean }) => void
}

const EMPTY_SUBMENU_SET: ReadonlySet<string> = new Set()

const NOOP_CONTROLLER: ContextMenuController = {
  isOpen: () => false,
  isOpenFor: () => false,
  openAt: () => {},
  openFromEvent: () => false,
  openFromAnchor: () => false,
  close: () => {},
}

const ContextMenuContext = createContext<ContextMenuController>(NOOP_CONTROLLER)

function normalizeSubmenuChildren(
  entries: readonly ContextMenuSubmenuChildEntry[]
): ContextMenuSubmenuChildEntry[] {
  const out: ContextMenuSubmenuChildEntry[] = []
  for (const entry of entries) {
    if (entry.kind === "separator") {
      if (out.length === 0) continue
      const prev = out[out.length - 1]
      if (!prev || prev.kind === "separator") continue
      out.push(entry)
      continue
    }
    out.push(entry)
  }
  while (out.length > 0 && out[out.length - 1]?.kind === "separator") {
    out.pop()
  }
  return out
}

function hasActionableEntry(entries: readonly ContextMenuEntry[]): boolean {
  return entries.some(
    (entry) =>
      entry.kind === "item" ||
      (entry.kind === "submenu" &&
        entry.items.some((child) => child.kind === "item"))
  )
}

/** Remove leading, trailing, or consecutive separators and empty submenus so dynamic menus stay clean. */
export function normalizeContextMenuEntries(
  entries: readonly ContextMenuEntry[]
): ContextMenuEntry[] {
  const out: ContextMenuEntry[] = []
  for (const entry of entries) {
    if (entry.kind === "separator") {
      if (out.length === 0) continue
      const prev = out[out.length - 1]
      if (!prev || prev.kind === "separator" || prev.kind === "header") continue
      out.push(entry)
      continue
    }
    if (entry.kind === "submenu") {
      const normalizedChildren = normalizeSubmenuChildren(entry.items)
      if (!normalizedChildren.some((child) => child.kind === "item")) continue
      out.push({ ...entry, items: normalizedChildren })
      continue
    }
    out.push(entry)
  }
  while (out.length > 0 && out[out.length - 1]?.kind === "separator") {
    out.pop()
  }
  return out
}

export function useContextMenu(): ContextMenuController {
  return useContext(ContextMenuContext)
}

/**
 * Convenience factory for `onContextMenu` handlers. Checks the native-menu
 * guard first and builds entries lazily only on right-click so large lists
 * pay zero render-time cost.
 */
export function createContextMenuHandler(
  controller: ContextMenuController,
  buildEntries: () => readonly ContextMenuEntry[],
  options?: () => ContextMenuOpenOptions | undefined
): (event: MouseEvent) => void {
  return (event: MouseEvent) => {
    if (shouldAllowNativeContextMenu(event)) return
    const entries = buildEntries()
    if (!hasActionableEntry(entries)) return
    const trigger =
      event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    const resolvedOptions = options?.()
    controller.openFromEvent(event, entries, {
      ...resolvedOptions,
      returnFocusTo:
        resolvedOptions?.returnFocusTo !== undefined
          ? resolvedOptions.returnFocusTo
          : trigger,
    })
  }
}

export function ContextMenuProvider(props: { children: JSX.Element }) {
  const t = useT()
  const [menu, setMenu] = createSignal<OpenMenuState | null>(null)
  const [position, setPosition] = createSignal<ContextMenuPoint>({ x: 0, y: 0 })
  const [activeKey, setActiveKey] = createSignal<string | null>(null)
  const [armedKey, setArmedKey] = createSignal<string | null>(null)
  const [armedAnnouncement, setArmedAnnouncement] = createSignal("")
  const [expandedSubmenus, setExpandedSubmenus] =
    createSignal<ReadonlySet<string>>(EMPTY_SUBMENU_SET)
  let menuRef: HTMLDivElement | undefined
  let openSeq = 0
  let reclampFrame: number | undefined
  /** The click that armed the item; none when a key did. */
  let armingClick: ClickMark | null = null
  let armedTimer: ReturnType<typeof setTimeout> | undefined
  let expiredPressTimer: ReturnType<typeof setTimeout> | undefined
  let confirmingPressKey: string | null = null
  let pendingExpiredArmKey: string | null = null
  let pendingPointerDisarmReclamp = false

  const clearArmed = (options?: { reclamp?: boolean }) => {
    const hadArmed = armedKey() !== null
    if (armedTimer !== undefined) {
      clearTimeout(armedTimer)
      armedTimer = undefined
    }
    if (expiredPressTimer !== undefined) {
      clearTimeout(expiredPressTimer)
      expiredPressTimer = undefined
    }
    armingClick = null
    confirmingPressKey = null
    pendingExpiredArmKey = null
    pendingPointerDisarmReclamp = false
    setArmedKey(null)
    setArmedAnnouncement("")
    if (hadArmed && options?.reclamp !== false && menu()) {
      scheduleReclamp()
    }
  }

  onCleanup(() => clearArmed({ reclamp: false }))

  const resolveConfirmConfig = (
    entry: ContextMenuItemEntry
  ): { label: string; timeoutMs: number } | null => {
    if (!entry.confirm) return null
    const opts = entry.confirm === true ? {} : entry.confirm
    const label =
      opts.label ??
      t(msg("Confirm {{label}}?"), {
        label: entry.label.trim().toLowerCase(),
      })
    const timeoutMs = opts.timeoutMs ?? INLINE_ACTION_CONFIRM_TIMEOUT_MS
    return { label, timeoutMs }
  }

  const itemKey = (id: string, parentSubmenuId?: string) =>
    parentSubmenuId ? `sub:${parentSubmenuId}:${id}` : `item:${id}`
  const submenuKey = (id: string) => `submenu:${id}`

  const focusableTargets = createMemo<FocusableMenuTarget[]>(() => {
    const current = menu()
    if (!current) return []
    const expanded = expandedSubmenus()
    const targets: FocusableMenuTarget[] = []
    for (const entry of current.entries) {
      if (entry.kind === "item") {
        if (!entry.disabled) {
          targets.push({
            kind: "item",
            key: itemKey(entry.id),
            entry,
          })
        }
      } else if (entry.kind === "submenu") {
        if (!entry.disabled) {
          targets.push({
            kind: "submenu",
            key: submenuKey(entry.id),
            entry,
          })
          if (expanded.has(entry.id)) {
            for (const child of entry.items) {
              if (child.kind === "item" && !child.disabled) {
                targets.push({
                  kind: "item",
                  key: itemKey(child.id, entry.id),
                  entry: child,
                  parentSubmenuId: entry.id,
                })
              }
            }
          }
        }
      }
    }
    return targets
  })

  const measureAndClamp = (point: ContextMenuPoint): boolean => {
    const el = menuRef
    if (!el) return false
    const rect = el.getBoundingClientRect()
    const measured = rect.width > 0 && rect.height > 0
    const width = rect.width || el.offsetWidth || 220
    const height = rect.height || el.offsetHeight || 200
    const next = clampContextMenuPosition(
      point,
      { width, height },
      { width: window.innerWidth, height: window.innerHeight }
    )
    setPosition((prev) =>
      prev.x === next.x && prev.y === next.y ? prev : next
    )
    return measured
  }

  const scheduleReclamp = () => {
    if (reclampFrame !== undefined) cancelAnimationFrame(reclampFrame)
    reclampFrame = requestAnimationFrame(() => {
      reclampFrame = undefined
      const current = menu()
      if (current) measureAndClamp(current.point)
    })
  }

  const close = (options?: { restoreFocus?: boolean }) => {
    const current = menu()
    if (!current) return
    clearArmed({ reclamp: false })
    if (reclampFrame !== undefined) {
      cancelAnimationFrame(reclampFrame)
      reclampFrame = undefined
    }
    setMenu(null)
    setActiveKey(null)
    setExpandedSubmenus(EMPTY_SUBMENU_SET)
    if (!options?.restoreFocus) return
    if (current.returnFocusTo?.isConnected) {
      current.returnFocusTo.focus({ preventScroll: true })
    } else {
      // The opener is gone. The menu leaves the page only on the next flush, so
      // let go of focus now: a chosen action can then see it needs a new home.
      menuRef?.blur()
    }
  }

  const openMenuState = (
    point: ContextMenuPoint,
    rawEntries: readonly ContextMenuEntry[],
    options: ContextMenuOpenOptions | undefined,
    toggleOnAnchorClick: boolean,
    origin: Element | null = options?.anchorElement ??
      options?.returnFocusTo ??
      null
  ) => {
    const entries = normalizeContextMenuEntries(rawEntries)
    if (!hasActionableEntry(entries)) {
      close()
      return
    }
    const nextId = ++openSeq
    const fallbackFocus =
      options?.returnFocusTo !== undefined
        ? options.returnFocusTo
        : document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null
    clearArmed({ reclamp: false })
    setPosition(point)
    setActiveKey(null)
    setExpandedSubmenus(EMPTY_SUBMENU_SET)
    setMenu({
      id: nextId,
      point,
      entries,
      ariaLabel: options?.ariaLabel,
      returnFocusTo: fallbackFocus,
      anchorElement: options?.anchorElement ?? null,
      origin,
      toggleOnAnchorClick,
    })
  }

  const openAt = (
    point: ContextMenuPoint,
    rawEntries: readonly ContextMenuEntry[],
    options?: ContextMenuOpenOptions
  ) => {
    openMenuState(point, rawEntries, options, false)
  }

  const openFromEvent = (
    event: MouseEvent,
    rawEntries: readonly ContextMenuEntry[],
    options?: ContextMenuOpenOptions
  ): boolean => {
    if (shouldAllowNativeContextMenu(event)) return false
    const entries = normalizeContextMenuEntries(rawEntries)
    if (!hasActionableEntry(entries)) return false
    event.preventDefault()
    event.stopPropagation()
    const trigger =
      event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    openMenuState(
      { x: event.clientX, y: event.clientY },
      entries,
      {
        ...options,
        returnFocusTo:
          options?.returnFocusTo !== undefined
            ? options.returnFocusTo
            : trigger,
      },
      false,
      event.target instanceof Element ? event.target : trigger
    )
    return true
  }

  const openFromAnchor = (
    anchor: HTMLElement,
    rawEntries: readonly ContextMenuEntry[],
    options?: ContextMenuOpenOptions
  ): boolean => {
    const current = menu()
    if (
      current &&
      current.toggleOnAnchorClick &&
      current.anchorElement === anchor
    ) {
      close({ restoreFocus: true })
      return false
    }
    const entries = normalizeContextMenuEntries(rawEntries)
    if (!hasActionableEntry(entries)) return false
    const rect = anchor.getBoundingClientRect()
    openMenuState(
      { x: rect.left, y: rect.bottom + 4 },
      entries,
      {
        ...options,
        anchorElement: anchor,
        returnFocusTo:
          options?.returnFocusTo !== undefined ? options.returnFocusTo : anchor,
      },
      true
    )
    return true
  }

  const activateItem = (
    entry: ContextMenuItemEntry,
    key: string,
    keyboard: boolean,
    click?: MouseEvent
  ) => {
    if (entry.disabled) return
    const confirmConfig = resolveConfirmConfig(entry)
    if (confirmConfig && armedKey() !== key) {
      clearArmed({ reclamp: false })
      armingClick = click ? markClick(click) : null
      setArmedKey(key)
      setActiveKey(key)
      setArmedAnnouncement(confirmConfig.label)
      armedTimer = setTimeout(() => {
        armedTimer = undefined
        if (armedKey() !== key) return
        // If a pointer press is already down on this armed item, let the
        // in-progress click confirm instead of disarming mid-click.
        if (confirmingPressKey === key) {
          pendingExpiredArmKey = key
          return
        }
        clearArmed()
      }, confirmConfig.timeoutMs)
      scheduleReclamp()
      return
    }
    // A double-click only asks; confirming takes a click of its own.
    if (confirmConfig && click && isSecondClick(armingClick, click)) return
    clearArmed({ reclamp: false })
    close({ restoreFocus: true })
    try {
      if (keyboard) entry.beforeKeyboardSelect?.()
      void Promise.resolve(entry.onSelect()).catch((error) => {
        console.error("Context menu action failed:", error)
      })
      if (keyboard && entry.keyboardFocusTarget)
        scheduleRestoreFocusIfDropped(entry.keyboardFocusTarget)
    } catch (error) {
      console.error("Context menu action failed:", error)
    }
  }

  const toggleSubmenu = (submenuId: string, expand?: boolean): boolean => {
    clearArmed()
    let nextExpanded = false
    setExpandedSubmenus((prev) => {
      const next = new Set(prev)
      const currentlyOpen = next.has(submenuId)
      nextExpanded = expand !== undefined ? expand : !currentlyOpen
      if (nextExpanded) next.add(submenuId)
      else next.delete(submenuId)
      return next
    })
    scheduleReclamp()
    return nextExpanded
  }

  const domIdForKey = (menuId: number, key: string) =>
    `ditto-context-menu-${menuId}-${key.replace(/[^a-zA-Z0-9_-]/g, "_")}`

  const selectKeyWithKeyboard = (key: string) => {
    if (armedKey() !== null && armedKey() !== key) {
      clearArmed()
    }
    setActiveKey(key)
    const activeEl = menuRef?.querySelector<HTMLElement>(
      `[data-context-menu-key="${CSS.escape ? CSS.escape(key) : key}"]`
    )
    activeEl?.scrollIntoView?.({ block: "nearest" })
  }

  // Clamp coordinates to the viewport once mounted & whenever menu opens,
  // and focus the menu surface for keyboard navigation.
  createEffect(
    () => menu(),
    (current) => {
      if (!current) return

      const measured = measureAndClamp(current.point)
      // Take focus now: on a slow page the next frame can be hundreds of
      // milliseconds away, and arrow keys pressed before it would be lost.
      menuRef?.focus({ preventScroll: true })
      const frame = requestAnimationFrame(() => {
        if (!measured) measureAndClamp(current.point)
        menuRef?.focus({ preventScroll: true })
      })

      const onPointerDown = (event: PointerEvent) => {
        if (event.target instanceof Node && menuRef?.contains(event.target)) {
          const currentArmed = armedKey()
          if (currentArmed !== null) {
            const armedEl = menuRef.querySelector<HTMLElement>(
              '[data-confirming="true"]'
            )
            if (armedEl && armedEl.contains(event.target)) {
              confirmingPressKey = currentArmed
            } else {
              // Defer reclamping until pointerup so pressing another item does
              // not shift the menu under the pointer mid-click.
              clearArmed({ reclamp: false })
              pendingPointerDisarmReclamp = true
            }
          }
          return
        }
        // Let the trigger button's own click handler toggle the menu closed
        // instead of closing on pointerdown and immediately reopening on click.
        if (
          current.toggleOnAnchorClick &&
          event.target instanceof Node &&
          current.anchorElement?.contains(event.target)
        ) {
          return
        }
        close({ restoreFocus: true })
      }

      const onPointerRelease = (event: PointerEvent) => {
        if (pendingPointerDisarmReclamp) {
          pendingPointerDisarmReclamp = false
          if (menu()) scheduleReclamp()
        }
        const pressedKey = confirmingPressKey
        if (pressedKey === null) return
        confirmingPressKey = null
        if (pendingExpiredArmKey !== pressedKey) return
        const armedEl = menuRef?.querySelector<HTMLElement>(
          '[data-confirming="true"]'
        )
        const releasedOnArmed =
          event.type === "pointerup" &&
          event.target instanceof Node &&
          !!armedEl?.contains(event.target)
        if (!releasedOnArmed) {
          clearArmed()
        } else {
          // Run in a macrotask so the follow-up click event (dispatched in a
          // separate task after pointerup) still sees the armed item first.
          if (expiredPressTimer !== undefined) clearTimeout(expiredPressTimer)
          expiredPressTimer = setTimeout(() => {
            expiredPressTimer = undefined
            if (pendingExpiredArmKey === pressedKey) {
              clearArmed()
            }
          }, 0)
        }
      }

      const onWindowContextMenu = (event: MouseEvent) => {
        if (event.target instanceof Node && menuRef?.contains(event.target)) {
          event.preventDefault()
          return
        }
        close({ restoreFocus: true })
      }

      const onWindowScroll = (event: Event) => {
        if (event.target instanceof Node && menuRef?.contains(event.target)) {
          return
        }
        // A scroller elsewhere leaves the menu's own place alone. The chat
        // scrolls many times a second while a reply streams, and that must not
        // close a menu opened in the sidebar.
        if (
          current.origin?.isConnected &&
          event.target instanceof Node &&
          !event.target.contains(current.origin)
        ) {
          return
        }
        close({ restoreFocus: true })
      }

      const onWindowResize = () => close({ restoreFocus: true })
      const onWindowBlur = () => close()

      window.addEventListener("pointerdown", onPointerDown, true)
      window.addEventListener("pointerup", onPointerRelease, true)
      window.addEventListener("pointercancel", onPointerRelease, true)
      window.addEventListener("contextmenu", onWindowContextMenu, true)
      window.addEventListener("scroll", onWindowScroll, true)
      window.addEventListener("resize", onWindowResize)
      window.addEventListener("blur", onWindowBlur)

      return () => {
        cancelAnimationFrame(frame)
        window.removeEventListener("pointerdown", onPointerDown, true)
        window.removeEventListener("pointerup", onPointerRelease, true)
        window.removeEventListener("pointercancel", onPointerRelease, true)
        window.removeEventListener("contextmenu", onWindowContextMenu, true)
        window.removeEventListener("scroll", onWindowScroll, true)
        window.removeEventListener("resize", onWindowResize)
        window.removeEventListener("blur", onWindowBlur)
      }
    }
  )

  const handleKeyDown = (event: KeyboardEvent) => {
    const activation = event.key === "Enter" || event.key === " "
    if (
      isComposingKey(event) ||
      (activation &&
        (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey))
    ) {
      // A focused item can also receive a native click from the browser.
      if (activation && event.target instanceof HTMLButtonElement)
        event.preventDefault()
      return
    }
    const current = menu()
    if (!current) return
    const targets = focusableTargets()

    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      if (armedKey() !== null) {
        clearArmed()
        return
      }
      const currentKey = activeKey()
      const currentPos = currentKey
        ? targets.findIndex((target) => target.key === currentKey)
        : -1
      const currentTarget = currentPos >= 0 ? targets[currentPos] : undefined
      if (currentTarget?.kind === "item" && currentTarget.parentSubmenuId) {
        const parentId = currentTarget.parentSubmenuId
        toggleSubmenu(parentId, false)
        selectKeyWithKeyboard(submenuKey(parentId))
        return
      }
      if (
        currentTarget?.kind === "submenu" &&
        expandedSubmenus().has(currentTarget.entry.id)
      ) {
        toggleSubmenu(currentTarget.entry.id, false)
        return
      }
      close({ restoreFocus: true })
      return
    }
    if (event.key === "Tab") {
      // Let native traversal continue from the opener instead of the portal.
      close({ restoreFocus: menuRef?.contains(document.activeElement) })
      return
    }
    if (targets.length === 0) return

    const currentKey = activeKey()
    const currentPos = currentKey
      ? targets.findIndex((target) => target.key === currentKey)
      : -1
    const currentTarget = currentPos >= 0 ? targets[currentPos] : undefined

    if (event.key === "ArrowDown") {
      event.preventDefault()
      const next =
        currentPos === -1
          ? targets[0]!
          : targets[(currentPos + 1) % targets.length]!
      selectKeyWithKeyboard(next.key)
      return
    }
    if (event.key === "ArrowUp") {
      event.preventDefault()
      const next =
        currentPos === -1
          ? targets[targets.length - 1]!
          : targets[(currentPos - 1 + targets.length) % targets.length]!
      selectKeyWithKeyboard(next.key)
      return
    }
    if (event.key === "ArrowRight") {
      if (currentTarget?.kind === "submenu") {
        event.preventDefault()
        const submenuId = currentTarget.entry.id
        if (!expandedSubmenus().has(submenuId)) {
          toggleSubmenu(submenuId, true)
        }
        const firstChild = currentTarget.entry.items.find(
          (child): child is ContextMenuItemEntry =>
            child.kind === "item" && !child.disabled
        )
        if (firstChild) {
          selectKeyWithKeyboard(itemKey(firstChild.id, submenuId))
        }
      }
      return
    }
    if (event.key === "ArrowLeft") {
      if (currentTarget?.kind === "item" && currentTarget.parentSubmenuId) {
        event.preventDefault()
        const parentId = currentTarget.parentSubmenuId
        toggleSubmenu(parentId, false)
        selectKeyWithKeyboard(submenuKey(parentId))
        return
      }
      if (
        currentTarget?.kind === "submenu" &&
        expandedSubmenus().has(currentTarget.entry.id)
      ) {
        event.preventDefault()
        toggleSubmenu(currentTarget.entry.id, false)
      }
      return
    }
    if (event.key === "Home") {
      event.preventDefault()
      selectKeyWithKeyboard(targets[0]!.key)
      return
    }
    if (event.key === "End") {
      event.preventDefault()
      selectKeyWithKeyboard(targets[targets.length - 1]!.key)
      return
    }
    if (activation) {
      event.preventDefault()
      // A held key must not both arm and confirm a destructive action.
      if (event.repeat) return
      const target = currentTarget ?? targets[0]
      if (!target) return
      if (target.kind === "submenu") {
        toggleSubmenu(target.entry.id)
      } else if (!target.entry.disabled) {
        activateItem(target.entry, target.key, true)
      }
      return
    }

    // Single-character typeahead for fast keyboard selection.
    if (
      event.key.length === 1 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      const needle = event.key.toLowerCase()
      const start = currentPos === -1 ? 0 : (currentPos + 1) % targets.length
      for (let offset = 0; offset < targets.length; offset += 1) {
        const candidate = targets[(start + offset) % targets.length]!
        if (candidate.entry.label.trim().toLowerCase().startsWith(needle)) {
          event.preventDefault()
          selectKeyWithKeyboard(candidate.key)
          return
        }
      }
    }
  }

  const controller: ContextMenuController = {
    isOpen: () => menu() !== null,
    isOpenFor: (anchor) => {
      if (!anchor) return false
      const current = menu()
      return current !== null && current.anchorElement === anchor
    },
    openAt,
    openFromEvent,
    openFromAnchor,
    close,
  }

  const renderItemButton = (
    menuId: number,
    entry: ContextMenuItemEntry,
    key: string,
    index: number,
    isNested = false
  ) => {
    const isCheckbox = entry.checked !== undefined
    const isConfirming = () => Boolean(entry.confirm) && armedKey() === key
    const confirmLabel = () => {
      if (!isConfirming()) return undefined
      return resolveConfirmConfig(entry)?.label
    }
    const visibleLabel = () => confirmLabel() ?? entry.label
    return (
      <button
        id={domIdForKey(menuId, key)}
        type="button"
        role={isCheckbox ? "menuitemcheckbox" : "menuitem"}
        aria-checked={
          isCheckbox ? (entry.checked ? "true" : "false") : undefined
        }
        aria-disabled={entry.disabled ? "true" : undefined}
        aria-label={confirmLabel()}
        disabled={entry.disabled}
        tabindex="-1"
        data-context-menu-item={entry.id}
        data-context-menu-key={key}
        data-context-menu-index={index}
        data-active={activeKey() === key ? "true" : undefined}
        data-danger={entry.danger ? "true" : undefined}
        data-confirming={isConfirming() ? "true" : undefined}
        class={cn(
          "ditto-context-menu__item",
          isNested && "ditto-context-menu__item--nested"
        )}
        // Not pointerenter: that also fires when the menu opens or scrolls under
        // a resting mouse, which would move the keyboard's starting point.
        onPointerMove={() => {
          if (!entry.disabled) {
            if (armedKey() !== null && armedKey() !== key) clearArmed()
            if (activeKey() !== key) setActiveKey(key)
          }
        }}
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          activateItem(entry, key, event.detail === 0, event)
        }}
      >
        <Show when={entry.icon}>
          {(renderIcon) => (
            <span class="ditto-context-menu__icon" aria-hidden="true">
              {renderIcon()()}
            </span>
          )}
        </Show>
        <span class="ditto-context-menu__label">{visibleLabel()}</span>
        <Show when={!isConfirming() && entry.shortcut}>
          {(shortcut) => (
            <span class="ditto-context-menu__shortcut">{shortcut()}</span>
          )}
        </Show>
        <Show when={isConfirming()}>
          <span class="ditto-context-menu__confirm-check" aria-hidden="true">
            <Check size={12} />
          </span>
        </Show>
        <Show when={!isConfirming() && isCheckbox}>
          <span class="ditto-context-menu__check" aria-hidden="true">
            <Show when={entry.checked}>
              <Check size={14} />
            </Show>
          </span>
        </Show>
      </button>
    )
  }

  return (
    <ContextMenuContext value={controller}>
      {props.children}
      <Show when={menu()}>
        {(current) => (
          <Portal mount={getInteractiveOverlayRoot()}>
            <div
              ref={(el) => {
                menuRef = el
              }}
              role="menu"
              tabindex="-1"
              data-testid="ditto-context-menu"
              data-slot="context-menu-content"
              aria-label={current().ariaLabel ?? t(msg("Context menu"))}
              aria-activedescendant={
                activeKey()
                  ? domIdForKey(current().id, activeKey()!)
                  : undefined
              }
              class={cn(
                "ditto-context-menu bg-popover text-foreground shadow-surface ring-1 ring-border"
              )}
              style={{
                left: `${position().x}px`,
                top: `${position().y}px`,
              }}
              onKeyDown={handleKeyDown}
              onContextMenu={(event) => {
                event.preventDefault()
                event.stopPropagation()
              }}
            >
              <For each={current().entries}>
                {(entry, index) => {
                  if (entry.kind === "separator") {
                    return (
                      <div
                        role="separator"
                        class="ditto-context-menu__separator"
                      />
                    )
                  }
                  if (entry.kind === "header") {
                    return (
                      <div
                        class="ditto-context-menu__header"
                        role="presentation"
                      >
                        <span class="ditto-context-menu__header-title">
                          {entry.label}
                        </span>
                        <Show when={entry.subtitle}>
                          {(subtitle) => (
                            <span class="ditto-context-menu__header-subtitle">
                              {subtitle()}
                            </span>
                          )}
                        </Show>
                      </div>
                    )
                  }
                  if (entry.kind === "submenu") {
                    const key = submenuKey(entry.id)
                    const expanded = () => expandedSubmenus().has(entry.id)
                    return (
                      <div
                        class="ditto-context-menu__submenu"
                        data-expanded={expanded() ? "true" : undefined}
                      >
                        <button
                          id={domIdForKey(current().id, key)}
                          type="button"
                          role="menuitem"
                          aria-haspopup="menu"
                          aria-expanded={expanded() ? "true" : "false"}
                          aria-disabled={entry.disabled ? "true" : undefined}
                          disabled={entry.disabled}
                          tabindex="-1"
                          data-context-menu-item={entry.id}
                          data-context-menu-key={key}
                          data-context-menu-index={index()}
                          data-active={activeKey() === key ? "true" : undefined}
                          class="ditto-context-menu__item ditto-context-menu__submenu-trigger"
                          onPointerMove={() => {
                            if (!entry.disabled && activeKey() !== key) {
                              setActiveKey(key)
                            }
                          }}
                          onClick={(event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            if (entry.disabled) return
                            setActiveKey(key)
                            toggleSubmenu(entry.id)
                          }}
                        >
                          <Show when={entry.icon}>
                            {(renderIcon) => (
                              <span
                                class="ditto-context-menu__icon"
                                aria-hidden="true"
                              >
                                {renderIcon()()}
                              </span>
                            )}
                          </Show>
                          <span class="ditto-context-menu__label">
                            {entry.label}
                          </span>
                          <span
                            class="ditto-context-menu__chevron"
                            aria-hidden="true"
                          >
                            <ChevronRight size={14} />
                          </span>
                        </button>
                        <Show when={expanded()}>
                          <div
                            role="group"
                            aria-label={entry.label}
                            class="ditto-context-menu__submenu-list"
                          >
                            <For each={entry.items}>
                              {(child, childIndex) => {
                                if (child.kind === "separator") {
                                  return (
                                    <div
                                      role="separator"
                                      class="ditto-context-menu__separator ditto-context-menu__separator--nested"
                                    />
                                  )
                                }
                                if (child.kind !== "item") return null
                                return renderItemButton(
                                  current().id,
                                  child,
                                  itemKey(child.id, entry.id),
                                  childIndex(),
                                  true
                                )
                              }}
                            </For>
                          </div>
                        </Show>
                      </div>
                    )
                  }
                  return renderItemButton(
                    current().id,
                    entry,
                    itemKey(entry.id),
                    index()
                  )
                }}
              </For>
            </div>
          </Portal>
        )}
      </Show>
      <span
        class="sr-only"
        role="status"
        aria-live="polite"
        data-testid="ditto-context-menu-status"
      >
        {armedAnnouncement()}
      </span>
    </ContextMenuContext>
  )
}
