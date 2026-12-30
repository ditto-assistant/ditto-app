import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { Minus, Plus, SlidersHorizontal } from "lucide-solid"
import type { ChatAgent } from "@/api/chatAgents"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { msg, T, useT } from "@/i18n"
import { triggerGestureHaptic } from "@/lib/haptics"
import { preloadLocalChats } from "@/desktop/lazy-local-chats"
import { type LocalService, localServices } from "@/desktop/local-chat-model"
import { createMobileLongPress } from "@/lib/mobileLongPress"
import {
  moveFocusFromPressed,
  scheduleRestoreFocusIfDropped,
} from "@/lib/restoreFocusIfDropped"
import {
  APP_LABELS,
  followAppHistory,
  isOtherAppsContainer,
  setSidebarDrill,
  sidebarAppDisplayName,
  sidebarAppLogoKey,
  useActiveAIAppId,
  useActiveAppProvider,
} from "./agentPane"
import AppAvatar from "./AppAvatar"
import {
  findDropSlotIndex,
  previewReorderedEntries,
  type SlotRect,
} from "./chatAppsDrag"
import {
  aiAppKey,
  chatAppOrder,
  hideChatApp,
  isChatAppHidden,
  messagingAppKey,
  moveChatAppToIndex,
  showAllChatApps,
  showChatApp,
  sortChatApps,
} from "./chatAppsPrefs"
import {
  type SidebarContextMenuTrigger,
  useSidebarContextMenus,
} from "./contextMenus/useSidebarContextMenus"
import { isComposingKey } from "@/lib/isComposingKey"

const DRAG_THRESHOLD_PX = 5

// Back and the edit controls can transfer focus before Enter is released.
function preventRepeatedEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

type SidebarAppEntry =
  | {
      key: string
      kind: "messaging"
      label: string
      provider: string
      mcpClient: false
      unread: number
      active: boolean
      app: { provider: string; total: number; pinned?: number; unread?: number }
    }
  | {
      key: string
      kind: "ai"
      label: string
      provider: string
      mcpClient: true
      unread: number
      active: boolean
      agent: ChatAgent
    }

interface ActiveTouchHold {
  pointerId: number
  startX: number
  startY: number
  target: HTMLElement
  entryKey: string
}

/**
 * Connected first-party apps in the pane (Telegram, Slack, Discord… plus
 * backend-promoted AI apps like Claude, ChatGPT/Codex, Grok, Cursor…).
 *
 * Always renders a compact home-screen tile grid (solid brand-color icon tiles,
 * no text labels) so accounts with many connected apps keep "Your agents"
 * immediately reachable. Desktop uses an edit mode with drag handles and a
 * visible drop target; mobile uses iOS-style press-and-hold wiggle mode with
 * minus badges, drag-to-reorder, and Done or tap-outside exit.
 */
export default function ChatAppsSection(props: {
  apps: Accessor<
    readonly {
      provider: string
      total: number
      pinned?: number
      unread?: number
    }[]
  >
  aiApps?: Accessor<readonly ChatAgent[]>
  onConnect?: () => void
  mobile?: boolean
  onNavigate?: () => void
  onDrill?: () => void
  registerEditEscape?: (exit: (() => void) | undefined) => void
}) {
  const t = useT()
  const contextMenus = useSidebarContextMenus()
  const longPress = createMobileLongPress({
    enabled: () => !!props.mobile && !editing(),
  })
  const activeProvider = useActiveAppProvider()
  const activeAIAppId = useActiveAIAppId()
  const [editing, setEditing] = createSignal(false)
  const [draggingKey, setDraggingKey] = createSignal<string | null>(null)
  const [dropIndex, setDropIndex] = createSignal<number | null>(null)
  const [dragPosition, setDragPosition] = createSignal<{
    x: number
    y: number
  } | null>(null)
  const [reorderAnnouncement, setReorderAnnouncement] = createSignal("")

  let sectionRef: HTMLElement | undefined
  let doneRef: HTMLButtonElement | undefined
  let gridRef: HTMLUListElement | undefined
  let activeDragCleanup: (() => void) | null = null
  let pendingHoldDragCleanup: (() => void) | null = null
  let outsideClickSuppressCleanup: (() => void) | null = null
  let activeTouchHold: ActiveTouchHold | null = null

  const clearPendingHoldDrag = (): void => {
    pendingHoldDragCleanup?.()
    pendingHoldDragCleanup = null
  }

  const clearOutsideClickSuppression = (): void => {
    outsideClickSuppressCleanup?.()
    outsideClickSuppressCleanup = null
  }

  const cancelActiveDrag = (): void => {
    activeDragCleanup?.()
    activeDragCleanup = null
  }

  // Visibility changes remove the pressed button. Done stays mounted in both grids.
  const focusDoneBeforeRemoval = (event: MouseEvent): void => {
    if (event.detail === 0 && document.activeElement === event.currentTarget)
      moveFocusFromPressed(event, { control: doneRef })
  }

  const exitEditing = (): void => {
    cancelActiveDrag()
    clearPendingHoldDrag()
    setEditing(false)
  }

  const restoreEditButton = () =>
    scheduleRestoreFocusIfDropped(() =>
      sectionRef?.querySelector<HTMLButtonElement>(".bot-apps-head__btn")
    )

  // Each edit control is replaced on activation. Follow the keyboard press
  // into the new mode unless focus has already moved elsewhere.
  const toggleEditing = (event: MouseEvent): void => {
    const follow =
      event.detail === 0 && document.activeElement === event.currentTarget
    if (editing()) {
      exitEditing()
      if (follow) restoreEditButton()
    } else {
      setEditing(true)
      if (follow) scheduleRestoreFocusIfDropped(() => doneRef)
    }
  }

  onCleanup(() => {
    longPress.dispose()
    cancelActiveDrag()
    clearPendingHoldDrag()
    clearOutsideClickSuppression()
  })

  const warmLocalChatsChunk = (entry: SidebarAppEntry): void => {
    if (
      entry.kind !== "messaging" ||
      typeof window === "undefined" ||
      !window.dittoDesktop?.channels
    ) {
      return
    }
    if (localServices.includes(entry.provider as LocalService)) {
      void preloadLocalChats()
    }
  }

  const aiApps = () => props.aiApps?.() ?? []

  // The agent rows' rule: phone home is a full-screen inbox, not a pane
  // beside an open chat, so nothing is marked selected there.
  const isActive = (provider: string): boolean =>
    !props.mobile && activeProvider() === provider

  const isAIAppActive = (agent: ChatAgent): boolean => {
    if (props.mobile) return false
    const active = activeAIAppId()
    return (
      !!active &&
      (active === agent.id ||
        (!!agent.mainThreadId && active === agent.mainThreadId))
    )
  }

  const aiAppName = (agent: ChatAgent): string =>
    isOtherAppsContainer(agent)
      ? t(msg("Other apps"))
      : sidebarAppDisplayName(agent) || t(msg("Coding client"))

  const allEntries = createMemo<SidebarAppEntry[]>(() => {
    const raw: SidebarAppEntry[] = [
      ...props.apps().map((app) => ({
        key: messagingAppKey(app.provider),
        kind: "messaging" as const,
        label: APP_LABELS[app.provider] ?? app.provider,
        provider: app.provider,
        mcpClient: false as const,
        unread: app.unread ?? 0,
        active: isActive(app.provider),
        app,
      })),
      ...aiApps().map((agent) => ({
        key: aiAppKey(agent.id),
        kind: "ai" as const,
        label: aiAppName(agent),
        provider: sidebarAppLogoKey(agent),
        mcpClient: true as const,
        unread: agent.unreadMessages ?? 0,
        active: isAIAppActive(agent),
        agent,
      })),
    ]
    return sortChatApps(raw, chatAppOrder())
  })

  const visibleEntries = createMemo(() =>
    allEntries().filter((entry) => !isChatAppHidden(entry.key))
  )
  const hiddenEntries = createMemo(() =>
    allEntries().filter((entry) => isChatAppHidden(entry.key))
  )

  const renderedVisibleEntries = createMemo(() =>
    previewReorderedEntries(visibleEntries(), draggingKey(), dropIndex())
  )

  const draggingEntry = createMemo(() => {
    const key = draggingKey()
    if (!key) return null
    return visibleEntries().find((entry) => entry.key === key) ?? null
  })

  const hasAny = () => allEntries().length > 0
  const heading = () =>
    aiApps().length > 0 ? t(msg("Apps")) : t(msg("Chat apps"))

  const tileIconSize = (): number => (props.mobile ? 48 : 38)

  const scrollToTop = (anchor: HTMLElement | null) => {
    // Open the app's chats at their header, not at the offset the pane was scrolled to.
    const scroller = anchor?.closest(".studio-sidebar-scroll")
    if (scroller) scroller.scrollTop = 0
  }

  const openEntry = (entry: SidebarAppEntry, anchor: HTMLElement | null) => {
    scrollToTop(anchor)
    props.onDrill?.()
    if (entry.kind === "messaging") {
      setSidebarDrill({ kind: "app", provider: entry.provider })
    } else {
      setSidebarDrill({ kind: "agent", agent: entry.agent, appOrigin: "tile" })
    }
  }

  const openEntryContextMenu = (
    trigger: SidebarContextMenuTrigger,
    entry: SidebarAppEntry
  ) => {
    const anchor =
      "preventDefault" in trigger
        ? trigger.currentTarget instanceof HTMLElement
          ? trigger.currentTarget
          : null
        : (trigger.returnFocusTo ?? null)
    if (entry.kind === "messaging") {
      contextMenus.openAppContextMenu(trigger, entry.app, {
        onOpen: () => openEntry(entry, anchor),
        onHide: () => hideChatApp(entry.key),
        onNavigate: props.onNavigate,
      })
    } else {
      contextMenus.openAgentContextMenu(trigger, entry.agent, {
        onShowHistory: () => openEntry(entry, anchor),
        onHide: () => hideChatApp(entry.key),
        onNavigate: props.onNavigate,
      })
    }
  }

  const measureSlotRects = (): SlotRect[] => {
    if (!gridRef) return []
    return Array.from(
      gridRef.querySelectorAll<HTMLElement>("[data-app-slot-index]")
    ).map((el) => {
      const rect = el.getBoundingClientRect()
      return {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      }
    })
  }

  const hitTestDropIndex = (
    slotRects: readonly SlotRect[],
    initialKeys: readonly string[],
    clientX: number,
    clientY: number,
    fallbackIndex: number
  ): number => {
    const geomIndex = findDropSlotIndex(
      slotRects,
      clientX,
      clientY,
      fallbackIndex
    )
    if (geomIndex !== -1) return geomIndex
    if (typeof document.elementFromPoint !== "function") return fallbackIndex
    const hit = document.elementFromPoint(clientX, clientY)
    if (!(hit instanceof Element)) return fallbackIndex
    const slotEl = hit.closest<HTMLElement>("[data-app-slot-index]")
    if (slotEl?.dataset.appSlotIndex !== undefined) {
      const parsed = Number(slotEl.dataset.appSlotIndex)
      if (
        Number.isInteger(parsed) &&
        parsed >= 0 &&
        parsed < initialKeys.length
      ) {
        return parsed
      }
    }
    const keyEl = hit.closest<HTMLElement>("[data-app-key]")
    const hitKey = keyEl?.dataset.appKey
    if (hitKey) {
      const idx = initialKeys.indexOf(hitKey)
      if (idx !== -1) return idx
    }
    return fallbackIndex
  }

  const beginTileDrag = (
    entry: SidebarAppEntry,
    input: {
      pointerId: number
      pointerType: string
      button?: number
      clientX: number
      clientY: number
      target: HTMLElement | null
    },
    options?: { armImmediately?: boolean }
  ): void => {
    if (!editing()) return
    if (
      input.pointerType === "mouse" &&
      input.button !== undefined &&
      input.button !== 0
    ) {
      return
    }
    const initialKeys = visibleEntries().map((item) => item.key)
    const initialIndex = initialKeys.indexOf(entry.key)
    if (initialIndex === -1 || initialKeys.length <= 1) return

    cancelActiveDrag()
    clearPendingHoldDrag()

    const startX = input.clientX
    const startY = input.clientY
    const tileRect = input.target?.getBoundingClientRect()
    const grabOffsetX =
      tileRect && tileRect.width > 0
        ? startX - tileRect.left
        : tileIconSize() / 2
    const grabOffsetY =
      tileRect && tileRect.height > 0
        ? startY - tileRect.top
        : tileIconSize() / 2
    const slotRects = measureSlotRects()
    let armed = false
    let currentDropIndex = initialIndex

    const arm = (x: number, y: number): void => {
      if (armed) return
      armed = true
      currentDropIndex = initialIndex
      try {
        input.target?.setPointerCapture?.(input.pointerId)
      } catch {
        // Pointer capture is best-effort; window listeners own tracking.
      }
      setDraggingKey(entry.key)
      setDropIndex(initialIndex)
      setDragPosition({ x: x - grabOffsetX, y: y - grabOffsetY })
      if (props.mobile) triggerGestureHaptic("selection")
    }

    const cleanupDrag = (): void => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onEnd)
      window.removeEventListener("pointercancel", onCancel)
      window.removeEventListener("keydown", onKeyDown, true)
      if (activeDragCleanup === cleanupDrag) activeDragCleanup = null
      setDraggingKey(null)
      setDropIndex(null)
      setDragPosition(null)
    }

    const onMove = (move: PointerEvent): void => {
      if (move.pointerId !== input.pointerId) return
      if (!armed) {
        if (
          Math.hypot(move.clientX - startX, move.clientY - startY) <
          DRAG_THRESHOLD_PX
        ) {
          return
        }
        arm(move.clientX, move.clientY)
      }
      move.preventDefault()
      setDragPosition({
        x: move.clientX - grabOffsetX,
        y: move.clientY - grabOffsetY,
      })
      const nextIndex = hitTestDropIndex(
        slotRects,
        initialKeys,
        move.clientX,
        move.clientY,
        currentDropIndex
      )
      if (
        nextIndex >= 0 &&
        nextIndex < initialKeys.length &&
        nextIndex !== currentDropIndex
      ) {
        currentDropIndex = nextIndex
        setDropIndex(nextIndex)
        if (props.mobile) triggerGestureHaptic("selection")
      }
    }

    const onEnd = (end: PointerEvent): void => {
      if (end.pointerId !== input.pointerId) return
      const targetIdx = currentDropIndex
      const wasArmed = armed
      cleanupDrag()
      if (!wasArmed || targetIdx === initialIndex) return
      if (moveChatAppToIndex(initialKeys, entry.key, targetIdx)) {
        if (props.mobile) triggerGestureHaptic("selection")
        setReorderAnnouncement(
          t(msg("Moved {{name}} to position {{position}} of {{total}}"), {
            name: entry.label,
            position: targetIdx + 1,
            total: initialKeys.length,
          })
        )
      }
    }

    const onCancel = (cancel: PointerEvent): void => {
      if (cancel.pointerId !== input.pointerId) return
      cleanupDrag()
    }

    const onKeyDown = (keyEvent: KeyboardEvent): void => {
      if (keyEvent.key !== "Escape") return
      keyEvent.preventDefault()
      keyEvent.stopPropagation()
      cleanupDrag()
    }

    activeDragCleanup = cleanupDrag
    window.addEventListener("pointermove", onMove, { passive: false })
    window.addEventListener("pointerup", onEnd)
    window.addEventListener("pointercancel", onCancel)
    window.addEventListener("keydown", onKeyDown, true)

    if (options?.armImmediately) {
      arm(startX, startY)
    }
  }

  const armContinuousMobileDrag = (entry: SidebarAppEntry): void => {
    const hold = activeTouchHold
    if (!hold || hold.entryKey !== entry.key || typeof window === "undefined") {
      return
    }
    clearPendingHoldDrag()
    const onMove = (move: PointerEvent): void => {
      if (move.pointerId !== hold.pointerId) return
      if (
        Math.hypot(move.clientX - hold.startX, move.clientY - hold.startY) <
        DRAG_THRESHOLD_PX
      ) {
        return
      }
      clearPendingHoldDrag()
      activeTouchHold = null
      beginTileDrag(
        entry,
        {
          pointerId: move.pointerId,
          pointerType: move.pointerType || "touch",
          clientX: move.clientX,
          clientY: move.clientY,
          target: hold.target,
        },
        { armImmediately: true }
      )
    }
    const onRelease = (end: PointerEvent): void => {
      if (end.pointerId !== hold.pointerId) return
      activeTouchHold = null
      clearPendingHoldDrag()
    }
    const cleanup = (): void => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onRelease)
      window.removeEventListener("pointercancel", onRelease)
    }
    pendingHoldDragCleanup = cleanup
    window.addEventListener("pointermove", onMove, { passive: false })
    window.addEventListener("pointerup", onRelease)
    window.addEventListener("pointercancel", onRelease)
  }

  const nudgeTile = (entry: SidebarAppEntry, delta: number): void => {
    const keys = visibleEntries().map((item) => item.key)
    const from = keys.indexOf(entry.key)
    const to = from + delta
    if (from === -1 || to < 0 || to >= keys.length) return
    if (moveChatAppToIndex(keys, entry.key, to)) {
      setReorderAnnouncement(
        t(msg("Moved {{name}} to position {{position}} of {{total}}"), {
          name: entry.label,
          position: to + 1,
          total: keys.length,
        })
      )
    }
  }

  // Exit edit mode on Escape (desktop and mobile) when not mid-drag.
  createEffect(
    () => editing(),
    (isEditing) => {
      if (!isEditing || typeof window === "undefined") return
      // A sheet owns Escape through its modal trap, including stacked menus.
      // Register with it instead of racing its earlier window listener.
      const register = props.registerEditEscape
      if (register) {
        register(() => {
          if (draggingKey() !== null) return
          exitEditing()
          restoreEditButton()
        })
        return () => register(undefined)
      }
      const onWindowKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape") return
        if (draggingKey() !== null) return
        event.preventDefault()
        const inEditor = sectionRef?.contains(document.activeElement)
        exitEditing()
        if (inEditor) restoreEditButton()
      }
      window.addEventListener("keydown", onWindowKeyDown)
      return () => {
        window.removeEventListener("keydown", onWindowKeyDown)
      }
    }
  )

  // Mobile iOS-style exit: tapping outside the app tiles / Done / hidden tray
  // exits wiggle mode without accidentally activating an item underneath.
  createEffect(
    () => !!props.mobile && editing(),
    (mobileEditing) => {
      if (!mobileEditing || typeof document === "undefined") return
      const onOutsidePointerDown = (event: PointerEvent) => {
        if (draggingKey() !== null) return
        const target = event.target
        if (
          target instanceof Element &&
          (target.closest(".bot-app-item") ||
            target.closest(".bot-apps-head__actions") ||
            target.closest(".bot-apps-hidden, .bot-apps-hidden__show-all"))
        ) {
          return
        }
        const outsideSection = !(
          target instanceof Node && sectionRef?.contains(target)
        )
        exitEditing()
        if (outsideSection && typeof window !== "undefined") {
          clearOutsideClickSuppression()
          const suppressClick = (clickEvent: MouseEvent) => {
            clickEvent.preventDefault()
            clickEvent.stopPropagation()
            clearOutsideClickSuppression()
          }
          const timer = setTimeout(clearOutsideClickSuppression, 400)
          outsideClickSuppressCleanup = () => {
            clearTimeout(timer)
            window.removeEventListener("click", suppressClick, true)
          }
          window.addEventListener("click", suppressClick, true)
        }
      }
      document.addEventListener("pointerdown", onOutsidePointerDown, true)
      return () => {
        document.removeEventListener("pointerdown", onOutsidePointerDown, true)
      }
    }
  )

  const unreadAriaLabel = (count: number): string =>
    count === 1
      ? t(msg("1 unread message"))
      : t(msg("{{count}} unread messages"), { count })

  return (
    <Show when={hasAny()}>
      <section
        ref={sectionRef}
        class="bot-chat-apps"
        aria-label={heading()}
        data-editing={editing() ? "" : undefined}
        data-mobile={props.mobile ? "" : undefined}
        data-dragging={draggingKey() ? "" : undefined}
      >
        <span class="sr-only" role="status" aria-live="polite">
          {reorderAnnouncement()}
        </span>
        <div class="bot-apps-head">
          <h3 class="bot-heading bot-apps-head__title">
            <span>{heading()}</span>
          </h3>
          <div class="bot-apps-head__actions">
            <Show when={!editing() && hiddenEntries().length > 0}>
              <button
                type="button"
                class="bot-apps-head__hidden-pill"
                data-testid="apps-hidden-count"
                aria-label={t(msg("Show {{count}} hidden apps"), {
                  count: hiddenEntries().length,
                })}
                onClick={toggleEditing}
              >
                {t(msg("{{count}} hidden"), { count: hiddenEntries().length })}
              </button>
            </Show>
            <Show
              when={editing()}
              fallback={
                <Tooltip
                  placement="bottom"
                  gutter={6}
                  open={props.mobile ? false : undefined}
                >
                  <TooltipTrigger
                    type="button"
                    class="bot-apps-head__btn"
                    data-testid="apps-edit-toggle"
                    aria-expanded="false"
                    aria-label={t(msg("Edit apps"))}
                    title={props.mobile ? t(msg("Edit apps")) : undefined}
                    onKeyDown={preventRepeatedEnter}
                    onClick={toggleEditing}
                  >
                    <SlidersHorizontal size={14} aria-hidden="true" />
                  </TooltipTrigger>
                  <TooltipContent class="bot-apps-tooltip">
                    {t(msg("Edit apps"))}
                  </TooltipContent>
                </Tooltip>
              }
            >
              <button
                type="button"
                ref={doneRef}
                class="bot-apps-head__done"
                data-testid="apps-edit-toggle"
                aria-expanded="true"
                onKeyDown={preventRepeatedEnter}
                onClick={toggleEditing}
              >
                <T>Done</T>
              </button>
            </Show>
          </div>
        </div>

        <Show
          when={visibleEntries().length > 0}
          fallback={
            <Show when={!editing()}>
              <div class="bot-apps-empty" data-testid="apps-all-hidden">
                <span>
                  <T>All apps hidden</T>
                </span>
                <button
                  type="button"
                  class="bot-apps-empty__show"
                  onClick={toggleEditing}
                >
                  <T>Manage</T>
                </button>
              </div>
            </Show>
          }
        >
          <ul
            ref={gridRef}
            class="bot-apps-grid"
            aria-label={heading()}
            data-labels={props.onDrill ? "shown" : "hidden"}
            data-tile-style="solid"
            data-reordering={draggingKey() ? "" : undefined}
          >
            <For each={renderedVisibleEntries()} keyed={(entry) => entry.key}>
              {(entry, index) => {
                const press = longPress.rowHandlers((trigger) => {
                  if (props.mobile) {
                    if (!editing()) {
                      setEditing(true)
                      armContinuousMobileDrag(entry())
                    }
                    return
                  }
                  if (editing()) return
                  openEntryContextMenu(trigger, entry())
                })
                const isDraggingThis = () => draggingKey() === entry().key
                const isDropTarget = () =>
                  isDraggingThis() && dropIndex() !== null
                const canDrag = () => editing() && visibleEntries().length > 1
                const buttonAriaLabel = () =>
                  editing()
                    ? t(msg("Reorder {{name}}"), { name: entry().label })
                    : undefined
                const tooltipEnabled = () => !props.mobile && !editing()
                return (
                  <li
                    class="bot-app-item"
                    data-app-key={entry().key}
                    data-app-slot-index={index()}
                    data-dragging={isDraggingThis() ? "" : undefined}
                    data-drop-target={isDropTarget() ? "" : undefined}
                  >
                    <div
                      class="bot-app-tile-wrap"
                      data-editing={editing() ? "" : undefined}
                      data-dragging={isDraggingThis() ? "" : undefined}
                      data-drop-target={isDropTarget() ? "" : undefined}
                    >
                      <Tooltip
                        placement="bottom"
                        gutter={6}
                        open={tooltipEnabled() ? undefined : false}
                      >
                        <TooltipTrigger
                          type="button"
                          class="bot-app-tile"
                          data-app-key={entry().key}
                          data-draggable={canDrag() ? "true" : undefined}
                          data-dragging={isDraggingThis() ? "" : undefined}
                          data-drop-target={isDropTarget() ? "" : undefined}
                          aria-current={
                            !editing() && entry().active ? "page" : undefined
                          }
                          aria-label={buttonAriaLabel()}
                          aria-roledescription={
                            canDrag() ? t(msg("sortable app")) : undefined
                          }
                          data-unread={entry().unread > 0 ? "" : undefined}
                          aria-keyshortcuts={
                            props.mobile && !editing() ? "Shift+F10" : undefined
                          }
                          onPointerEnter={() => {
                            if (!editing()) warmLocalChatsChunk(entry())
                          }}
                          onFocus={() => {
                            if (!editing()) warmLocalChatsChunk(entry())
                          }}
                          onPointerDown={(event: PointerEvent) => {
                            if (editing()) {
                              beginTileDrag(entry(), {
                                pointerId: event.pointerId,
                                pointerType: event.pointerType,
                                button: event.button,
                                clientX: event.clientX,
                                clientY: event.clientY,
                                target:
                                  event.currentTarget instanceof HTMLElement
                                    ? event.currentTarget
                                    : null,
                              })
                              return
                            }
                            if (
                              props.mobile &&
                              (event.pointerType === "touch" ||
                                event.pointerType === "pen") &&
                              event.isPrimary &&
                              event.currentTarget instanceof HTMLElement
                            ) {
                              activeTouchHold = {
                                pointerId: event.pointerId,
                                startX: event.clientX,
                                startY: event.clientY,
                                target: event.currentTarget,
                                entryKey: entry().key,
                              }
                            }
                            press.onPointerDown(event)
                          }}
                          onPointerMove={(event: PointerEvent) => {
                            if (!editing()) press.onPointerMove(event)
                          }}
                          onPointerUp={(event: PointerEvent) => {
                            if (
                              activeTouchHold?.pointerId === event.pointerId
                            ) {
                              activeTouchHold = null
                            }
                            if (!editing()) press.onPointerUp(event)
                          }}
                          onPointerCancel={(event: PointerEvent) => {
                            if (
                              activeTouchHold?.pointerId === event.pointerId
                            ) {
                              activeTouchHold = null
                            }
                            if (!editing()) press.onPointerCancel(event)
                          }}
                          onContextMenu={(event: MouseEvent) => {
                            if (editing()) {
                              event.preventDefault()
                              return
                            }
                            press.onContextMenu(event)
                          }}
                          onKeyDown={(event: KeyboardEvent) => {
                            if (editing()) {
                              if (isComposingKey(event)) return
                              if (
                                event.altKey ||
                                event.ctrlKey ||
                                event.metaKey ||
                                event.shiftKey
                              )
                                return
                              if (
                                event.key === "ArrowLeft" ||
                                event.key === "ArrowUp"
                              ) {
                                event.preventDefault()
                                nudgeTile(entry(), -1)
                                return
                              }
                              if (
                                event.key === "ArrowRight" ||
                                event.key === "ArrowDown"
                              ) {
                                event.preventDefault()
                                nudgeTile(entry(), 1)
                                return
                              }
                              return
                            }
                            preventRepeatedEnter(event)
                            press.onKeyDown(event)
                          }}
                          onClick={(event: MouseEvent) => {
                            if (editing()) {
                              event.preventDefault()
                              return
                            }
                            if (longPress.consumeSuppressedClick(event)) return
                            const app = entry()
                            followAppHistory(
                              event,
                              app.kind === "messaging"
                                ? app.provider
                                : app.agent
                            )
                            openEntry(
                              app,
                              event.currentTarget instanceof HTMLElement
                                ? event.currentTarget
                                : null
                            )
                          }}
                        >
                          <span class="bot-app-tile__frame">
                            <AppAvatar
                              provider={entry().provider}
                              mcpClient={entry().mcpClient}
                              size={tileIconSize()}
                              active={!editing() && entry().active}
                            />
                            <Show
                              when={
                                editing() &&
                                !props.mobile &&
                                visibleEntries().length > 1 &&
                                !isDraggingThis()
                              }
                            >
                              <span
                                class="bot-app-tile__drag-grip"
                                data-testid="apps-drag-handle"
                                aria-hidden="true"
                              >
                                <svg
                                  width="12"
                                  height="6"
                                  viewBox="0 0 12 6"
                                  fill="currentColor"
                                  aria-hidden="true"
                                >
                                  <circle cx="2" cy="1.5" r="1" />
                                  <circle cx="6" cy="1.5" r="1" />
                                  <circle cx="10" cy="1.5" r="1" />
                                  <circle cx="2" cy="4.5" r="1" />
                                  <circle cx="6" cy="4.5" r="1" />
                                  <circle cx="10" cy="4.5" r="1" />
                                </svg>
                              </span>
                            </Show>
                          </span>
                          <span
                            class={
                              props.onDrill ? "bot-app-tile__label" : "sr-only"
                            }
                          >
                            {entry().label}
                          </span>
                          {/* No visible count on app tiles: the chats
                              inside carry their own unread state. Screen
                              readers still hear it in the tile's name. */}
                          <Show when={!editing() && entry().unread > 0}>
                            <span class="bot-app-tile__unread">
                              {", "}
                              {unreadAriaLabel(entry().unread)}
                            </span>
                          </Show>
                        </TooltipTrigger>
                        <Show when={tooltipEnabled()}>
                          <TooltipContent class="bot-apps-tooltip">
                            {entry().label}
                          </TooltipContent>
                        </Show>
                      </Tooltip>
                      <Show when={editing() && !isDraggingThis()}>
                        <button
                          type="button"
                          class="bot-app-tile__edit-badge bot-app-tile__edit-badge--hide"
                          data-testid="apps-hide-tile"
                          aria-label={t(msg("Hide {{name}}"), {
                            name: entry().label,
                          })}
                          onPointerEnter={() => {
                            if (!editing()) warmLocalChatsChunk(entry())
                          }}
                          onFocus={() => {
                            if (!editing()) warmLocalChatsChunk(entry())
                          }}
                          onPointerDown={(event: PointerEvent) => {
                            event.stopPropagation()
                          }}
                          onClick={(event: MouseEvent) => {
                            event.stopPropagation()
                            focusDoneBeforeRemoval(event)
                            hideChatApp(entry().key)
                          }}
                        >
                          <Minus
                            size={11}
                            stroke-width={3}
                            aria-hidden="true"
                          />
                        </button>
                      </Show>
                    </div>
                  </li>
                )
              }}
            </For>
          </ul>
        </Show>

        <Show when={draggingEntry() && dragPosition()}>
          {(_) => {
            const active = () => draggingEntry()!
            const pos = () => dragPosition()!
            return (
              <div
                class="bot-app-drag-ghost"
                data-testid="apps-drag-ghost"
                data-app-key={active().key}
                aria-hidden="true"
                style={{
                  width: `${tileIconSize()}px`,
                  height: `${tileIconSize()}px`,
                  transform: `translate3d(${pos().x}px, ${pos().y}px, 0) scale(1.08)`,
                }}
              >
                <AppAvatar
                  provider={active().provider}
                  mcpClient={active().mcpClient}
                  size={tileIconSize()}
                />
              </div>
            )
          }}
        </Show>

        <Show when={editing() && props.onConnect}>
          <button
            type="button"
            class="bot-apps-hidden__show-all"
            onClick={() => {
              exitEditing()
              props.onConnect?.()
            }}
          >
            <Plus size={14} aria-hidden="true" />
            <T>Connect apps</T>
          </button>
        </Show>
        <Show when={editing() && hiddenEntries().length > 0}>
          <div class="bot-apps-hidden" data-testid="apps-hidden-area">
            <div class="bot-apps-hidden__head">
              <span class="bot-apps-hidden__title">
                {t(msg("Hidden ({{count}})"), {
                  count: hiddenEntries().length,
                })}
              </span>
              <button
                type="button"
                class="bot-apps-hidden__show-all"
                data-testid="apps-show-all"
                onClick={(event) => {
                  focusDoneBeforeRemoval(event)
                  showAllChatApps()
                }}
              >
                <T>Show all</T>
              </button>
            </div>
            <ul
              class="bot-apps-grid bot-apps-grid--hidden"
              aria-label={t(msg("Hidden apps"))}
              data-labels="shown"
              data-tile-style="solid"
            >
              <For each={hiddenEntries()} keyed={(entry) => entry.key}>
                {(entry) => (
                  <li class="bot-app-item">
                    <button
                      type="button"
                      class="bot-app-tile bot-app-tile--hidden"
                      data-app-key={entry().key}
                      aria-label={t(msg("Show {{name}}"), {
                        name: entry().label,
                      })}
                      onClick={(event) => {
                        focusDoneBeforeRemoval(event)
                        showChatApp(entry().key)
                      }}
                    >
                      <span class="bot-app-tile__frame">
                        <AppAvatar
                          provider={entry().provider}
                          mcpClient={entry().mcpClient}
                          size={props.mobile ? 44 : 34}
                        />
                        <span
                          class="bot-app-tile__edit-badge bot-app-tile__edit-badge--show"
                          aria-hidden="true"
                        >
                          <Plus size={11} stroke-width={3} />
                        </span>
                      </span>
                      <span class="bot-app-tile__label">{entry().label}</span>
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>
      </section>
    </Show>
  )
}
