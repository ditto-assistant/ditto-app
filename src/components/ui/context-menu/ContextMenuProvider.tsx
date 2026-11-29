import {
  type Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  useContext,
} from "solid-js"
import { Portal } from "@solidjs/web"
import type { JSX } from "@solidjs/web"
import { Check } from "@/components/shell/AppIcons"
import { msg, useT } from "@/i18n"
import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { cn } from "@/lib/utils"
import { shouldAllowNativeContextMenu } from "./guard"
import { clampContextMenuPosition } from "./position"
import type {
  ContextMenuEntry,
  ContextMenuItemEntry,
  ContextMenuOpenOptions,
  ContextMenuPoint,
} from "./types"
import "./context-menu.css"

type OpenMenuState = {
  id: number
  point: ContextMenuPoint
  entries: ContextMenuEntry[]
  ariaLabel?: string
  returnFocusTo: HTMLElement | null
}

export type ContextMenuController = {
  isOpen: Accessor<boolean>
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
  close: (options?: { restoreFocus?: boolean }) => void
}

const NOOP_CONTROLLER: ContextMenuController = {
  isOpen: () => false,
  openAt: () => {},
  openFromEvent: () => false,
  close: () => {},
}

const ContextMenuContext = createContext<ContextMenuController>(NOOP_CONTROLLER)

/** Remove leading, trailing, or consecutive separators so dynamic menus stay clean. */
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
    if (!entries.some((entry) => entry.kind === "item")) return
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
  const [activeIndex, setActiveIndex] = createSignal<number>(-1)
  let menuRef: HTMLDivElement | undefined
  let openSeq = 0

  const selectableIndices = createMemo(() => {
    const current = menu()
    if (!current) return [] as number[]
    const indices: number[] = []
    current.entries.forEach((entry, index) => {
      if (entry.kind === "item" && !entry.disabled) indices.push(index)
    })
    return indices
  })

  const close = (options?: { restoreFocus?: boolean }) => {
    const current = menu()
    if (!current) return
    setMenu(null)
    setActiveIndex(-1)
    if (options?.restoreFocus && current.returnFocusTo?.isConnected) {
      current.returnFocusTo.focus({ preventScroll: true })
    }
  }

  const openAt = (
    point: ContextMenuPoint,
    rawEntries: readonly ContextMenuEntry[],
    options?: ContextMenuOpenOptions
  ) => {
    const entries = normalizeContextMenuEntries(rawEntries)
    if (!entries.some((entry) => entry.kind === "item")) {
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
    setPosition(point)
    setActiveIndex(-1)
    setMenu({
      id: nextId,
      point,
      entries,
      ariaLabel: options?.ariaLabel,
      returnFocusTo: fallbackFocus,
    })
  }

  const openFromEvent = (
    event: MouseEvent,
    rawEntries: readonly ContextMenuEntry[],
    options?: ContextMenuOpenOptions
  ): boolean => {
    if (shouldAllowNativeContextMenu(event)) return false
    const entries = normalizeContextMenuEntries(rawEntries)
    if (!entries.some((entry) => entry.kind === "item")) return false
    event.preventDefault()
    event.stopPropagation()
    const trigger =
      event.currentTarget instanceof HTMLElement ? event.currentTarget : null
    openAt({ x: event.clientX, y: event.clientY }, entries, {
      ...options,
      returnFocusTo:
        options?.returnFocusTo !== undefined ? options.returnFocusTo : trigger,
    })
    return true
  }

  const activateItem = (entry: ContextMenuItemEntry) => {
    if (entry.disabled) return
    close({ restoreFocus: true })
    try {
      void Promise.resolve(entry.onSelect()).catch((error) => {
        console.error("Context menu action failed:", error)
      })
    } catch (error) {
      console.error("Context menu action failed:", error)
    }
  }

  const itemDomId = (menuId: number, index: number) =>
    `ditto-context-menu-${menuId}-item-${index}`

  const selectIndexWithKeyboard = (idx: number) => {
    setActiveIndex(idx)
    const activeEl = menuRef?.querySelector<HTMLElement>(
      `[data-context-menu-index="${idx}"]`
    )
    activeEl?.scrollIntoView?.({ block: "nearest" })
  }

  // Clamp coordinates to the viewport once mounted & whenever menu opens,
  // and focus the menu surface for keyboard navigation.
  createEffect(
    () => menu(),
    (current) => {
      if (!current) return

      const updatePosition = () => {
        const el = menuRef
        if (!el) return
        const rect = el.getBoundingClientRect()
        const width = rect.width || el.offsetWidth || 220
        const height = rect.height || el.offsetHeight || 200
        setPosition(
          clampContextMenuPosition(
            current.point,
            { width, height },
            { width: window.innerWidth, height: window.innerHeight }
          )
        )
      }

      updatePosition()
      const frame = requestAnimationFrame(() => {
        updatePosition()
        menuRef?.focus({ preventScroll: true })
      })

      const onPointerDown = (event: PointerEvent) => {
        if (event.target instanceof Node && menuRef?.contains(event.target)) {
          return
        }
        close({ restoreFocus: true })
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
        close({ restoreFocus: true })
      }

      const onWindowResize = () => close({ restoreFocus: true })
      const onWindowBlur = () => close()

      window.addEventListener("pointerdown", onPointerDown, true)
      window.addEventListener("contextmenu", onWindowContextMenu, true)
      window.addEventListener("scroll", onWindowScroll, true)
      window.addEventListener("resize", onWindowResize)
      window.addEventListener("blur", onWindowBlur)

      return () => {
        cancelAnimationFrame(frame)
        window.removeEventListener("pointerdown", onPointerDown, true)
        window.removeEventListener("contextmenu", onWindowContextMenu, true)
        window.removeEventListener("scroll", onWindowScroll, true)
        window.removeEventListener("resize", onWindowResize)
        window.removeEventListener("blur", onWindowBlur)
      }
    }
  )

  const handleKeyDown = (event: KeyboardEvent) => {
    const current = menu()
    if (!current) return
    const enabled = selectableIndices()

    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      close({ restoreFocus: true })
      return
    }
    if (event.key === "Tab") {
      close({ restoreFocus: false })
      return
    }
    if (enabled.length === 0) return

    const currentPos = enabled.indexOf(activeIndex())

    if (event.key === "ArrowDown") {
      event.preventDefault()
      const next =
        currentPos === -1
          ? enabled[0]!
          : enabled[(currentPos + 1) % enabled.length]!
      selectIndexWithKeyboard(next)
      return
    }
    if (event.key === "ArrowUp") {
      event.preventDefault()
      const next =
        currentPos === -1
          ? enabled[enabled.length - 1]!
          : enabled[(currentPos - 1 + enabled.length) % enabled.length]!
      selectIndexWithKeyboard(next)
      return
    }
    if (event.key === "Home") {
      event.preventDefault()
      selectIndexWithKeyboard(enabled[0]!)
      return
    }
    if (event.key === "End") {
      event.preventDefault()
      selectIndexWithKeyboard(enabled[enabled.length - 1]!)
      return
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault()
      const idx = activeIndex() >= 0 ? activeIndex() : enabled[0]!
      const entry = idx >= 0 ? current.entries[idx] : undefined
      if (entry?.kind === "item" && !entry.disabled) {
        activateItem(entry)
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
      const start = currentPos === -1 ? 0 : (currentPos + 1) % enabled.length
      for (let offset = 0; offset < enabled.length; offset += 1) {
        const idx = enabled[(start + offset) % enabled.length]!
        const candidate = current.entries[idx]
        if (
          candidate?.kind === "item" &&
          candidate.label.trim().toLowerCase().startsWith(needle)
        ) {
          event.preventDefault()
          selectIndexWithKeyboard(idx)
          return
        }
      }
    }
  }

  const controller: ContextMenuController = {
    isOpen: () => menu() !== null,
    openAt,
    openFromEvent,
    close,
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
                activeIndex() >= 0
                  ? itemDomId(current().id, activeIndex())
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
                  const isCheckbox = entry.checked !== undefined
                  return (
                    <button
                      id={itemDomId(current().id, index())}
                      type="button"
                      role={isCheckbox ? "menuitemcheckbox" : "menuitem"}
                      aria-checked={
                        isCheckbox
                          ? entry.checked
                            ? "true"
                            : "false"
                          : undefined
                      }
                      aria-disabled={entry.disabled ? "true" : undefined}
                      disabled={entry.disabled}
                      tabindex="-1"
                      data-context-menu-item={entry.id}
                      data-context-menu-index={index()}
                      data-active={
                        activeIndex() === index() ? "true" : undefined
                      }
                      data-danger={entry.danger ? "true" : undefined}
                      class="ditto-context-menu__item"
                      onPointerMove={() => {
                        if (!entry.disabled) setActiveIndex(index())
                      }}
                      onClick={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        activateItem(entry)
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
                      <Show when={entry.shortcut}>
                        {(shortcut) => (
                          <span class="ditto-context-menu__shortcut">
                            {shortcut()}
                          </span>
                        )}
                      </Show>
                      <Show when={isCheckbox}>
                        <span
                          class="ditto-context-menu__check"
                          aria-hidden="true"
                        >
                          <Show when={entry.checked}>
                            <Check size={14} />
                          </Show>
                        </span>
                      </Show>
                    </button>
                  )
                }}
              </For>
            </div>
          </Portal>
        )}
      </Show>
    </ContextMenuContext>
  )
}
