import { type Component, createEffect, For, onCleanup, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { Bell, Bot, Check, Info, Link2, Users } from "lucide-solid"
import {
  markAllV2NotificationsSeen,
  toggleV2NotificationsPopover,
  type V2Notification,
  v2Notifications,
  v2NotificationsPopoverOpen,
} from "@/components/v2/v2Notifications"
import { reviveV2GenUICard } from "@/components/v2/genUIDeckIndex"
import {
  showV2Cards,
  v2CardSurfaceView,
} from "@/components/v2/v2CardSurfaceState"

const kindIcon = (kind: V2Notification["kind"]) => {
  switch (kind) {
    case "gen_ui":
      return Check
    case "agent_job":
      return Bot
    case "friend":
      return Users
    case "mcp":
      return Link2
    default:
      return Info
  }
}

const timeAgo = (timestamp: number): string => {
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
  if (seconds < 60) return "now"
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

const activate = (entry: V2Notification): void => {
  toggleV2NotificationsPopover(false)
  if (entry.cardUI) {
    // Resolve uiId → the card's CURRENT deck id at tap time. Message ids
    // churn (optimistic → streamed → persisted), so a deck id captured at
    // notify time can be stale by the time the row is tapped.
    reviveV2GenUICard(entry.cardUI)
    return
  }
  if (entry.href) window.location.assign(entry.href)
}

/** Shared list body between the popover and the full-screen surface. */
export const V2NotificationList: Component<{ emptyHint?: string }> = (
  props
) => (
  <Show
    when={v2Notifications().length > 0}
    fallback={
      <div class="v2-notifications-empty">
        <Bell aria-hidden="true" />
        <strong>You're all caught up</strong>
        <span>
          {props.emptyHint ??
            "Agent updates, approvals, and connection changes land here."}
        </span>
      </div>
    }
  >
    <ul class="v2-notifications-list">
      <For each={v2Notifications()}>
        {(entry) => {
          const Icon = kindIcon(entry.kind)
          return (
            <li>
              <button
                type="button"
                class="v2-notification-row"
                data-kind={entry.kind}
                onClick={() => activate(entry)}
              >
                <span class="v2-notification-icon" aria-hidden="true">
                  <Icon />
                </span>
                <span class="v2-notification-copy">
                  <strong>{entry.title}</strong>
                  <span>{entry.body}</span>
                </span>
                <time class="v2-notification-time">
                  {timeAgo(entry.timestamp)}
                </time>
              </button>
            </li>
          )
        }}
      </For>
    </ul>
  </Show>
)

/**
 * Flush-top popover under the app header — the lightweight, non-interrupting
 * notification pattern the Aug 28 meeting picked. "View all" expands into the
 * full-screen surface that replaced the swipe deck.
 */
export const V2NotificationsPopover: Component = () => {
  // Escape closes the popover and hands focus back to the bell that opened
  // it, so keyboard users are not stranded behind the click-eating backdrop.
  createEffect(() => {
    if (!v2NotificationsPopoverOpen()) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      toggleV2NotificationsPopover(false)
      document.querySelector<HTMLElement>(".v2-card-indicator-toggle")?.focus()
    }
    document.addEventListener("keydown", onKeyDown)
    onCleanup(() => document.removeEventListener("keydown", onKeyDown))
  })

  return (
    <Show when={v2NotificationsPopoverOpen()}>
      {/* Portal to <body>: the bell lives in the shell header, whose
        backdrop-filter makes it the containing block for position:fixed —
        rendered in place, the panel positioned against (and was clipped by)
        the header instead of the viewport. */}
      <Portal>
        {/* v2-portal-scope re-establishes the theme tokens outside the shell
          subtree — without it every var() resolves to nothing at <body>. */}
        <div class="v2-portal-scope">
          <div
            class="v2-notifications-popover-backdrop"
            onClick={() => toggleV2NotificationsPopover(false)}
          />
          <section
            class="v2-notifications-popover"
            role="dialog"
            aria-label="Notifications"
          >
            <header class="v2-notifications-header">
              <h2>Notifications</h2>
              <button
                type="button"
                class="v2-notifications-view-all"
                onClick={() => {
                  toggleV2NotificationsPopover(false)
                  showV2Cards()
                }}
              >
                View all
              </button>
            </header>
            <V2NotificationList />
          </section>
        </div>
      </Portal>
    </Show>
  )
}

/** Full-screen notifications — the surface that used to be the card deck. */
export const V2NotificationsSurface: Component<{ onDone?: () => void }> = (
  props
) => (
  <section
    id="v2-attention-card-surface"
    class="v2-notifications-surface"
    aria-label="Notifications"
  >
    <header class="v2-notifications-header is-surface">
      <h2>Notifications</h2>
      <div class="v2-notifications-header-actions">
        <button
          type="button"
          class="v2-notifications-view-all"
          onClick={() => markAllV2NotificationsSeen()}
        >
          Mark all read
        </button>
        <Show when={v2CardSurfaceView() === "cards" && props.onDone}>
          <button
            type="button"
            class="v2-notifications-view-all"
            onClick={() => props.onDone?.()}
          >
            Done
          </button>
        </Show>
      </div>
    </header>
    <V2NotificationList emptyHint="When Ditto has something for you — an agent finishing, a card to answer, a new connection — it appears here." />
  </section>
)
