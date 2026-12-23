import {
  ArrowDown,
  ArrowUp,
  Check,
  ExternalLink,
  Pin,
  PinOff,
} from "lucide-solid"
import { createSignal, For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import type { ContextMenuEntry } from "@/components/ui/context-menu"
import {
  type DiscordChannelNode,
  discordConversationURLs,
  type DiscordServerGroup,
  type LocalConversation,
} from "./local-chat-model"
import "./discord-channel-pins.css"

export interface DiscordChannelMenuOptions {
  conversation: LocalConversation
  isPinned: boolean
  pinnedIndex: number
  pinnedCount: number
  onTogglePin: () => void
  onMoveUp?: () => void
  onMoveDown?: () => void
  onMarkRead?: () => void
  onOpenInDiscord?: () => void
}

export function buildDiscordChannelContextMenuEntries(
  options: DiscordChannelMenuOptions
): ContextMenuEntry[] {
  const { conversation, isPinned, pinnedIndex, pinnedCount } = options
  const prefix =
    conversation.kind === "announcement"
      ? "📢 "
      : conversation.kind === "thread"
        ? "↳ "
        : "#"
  const entries: ContextMenuEntry[] = [
    {
      kind: "header",
      label: `${prefix}${conversation.title || "Untitled channel"}`,
      subtitle: conversation.guildName || undefined,
    },
    {
      kind: "item",
      id: isPinned ? "unpin-channel" : "pin-channel",
      label: isPinned ? "Unpin channel" : "Pin channel",
      icon: () => (isPinned ? <PinOff size={14} /> : <Pin size={14} />),
      onSelect: options.onTogglePin,
    },
  ]

  if (isPinned && pinnedCount > 1) {
    entries.push(
      {
        kind: "item",
        id: "move-pinned-channel-up",
        label: "Move up",
        icon: () => <ArrowUp size={14} />,
        disabled: pinnedIndex <= 0,
        onSelect: () => options.onMoveUp?.(),
      },
      {
        kind: "item",
        id: "move-pinned-channel-down",
        label: "Move down",
        icon: () => <ArrowDown size={14} />,
        disabled: pinnedIndex < 0 || pinnedIndex >= pinnedCount - 1,
        onSelect: () => options.onMoveDown?.(),
      }
    )
  }

  const extra: ContextMenuEntry[] = []
  if (conversation.hasUnread && options.onMarkRead) {
    extra.push({
      kind: "item",
      id: "mark-channel-read",
      label: "Mark as read",
      icon: () => <Check size={14} />,
      onSelect: options.onMarkRead,
    })
  }
  if (discordConversationURLs(conversation) && options.onOpenInDiscord) {
    extra.push({
      kind: "item",
      id: "open-channel-in-discord",
      label: "Open in Discord",
      icon: () => <ExternalLink size={14} />,
      onSelect: options.onOpenInDiscord,
    })
  }
  if (extra.length > 0) {
    entries.push({ kind: "separator" }, ...extra)
  }
  return entries
}

const PINNED_DRAG_MIME = "application/x-ditto-discord-pinned-channel"

function pinnedDragServerMime(serverKey: string): string {
  // Browsers lowercase MIME type strings in dataTransfer.types and expose them
  // during dragover even across windows when getData() is restricted.
  const encoded = encodeURIComponent(serverKey).replace(/%/g, "_").toLowerCase()
  return `application/x-ditto-discord-pinned-server-${encoded}`
}

interface PinnedDragPayload {
  serverKey: string
  channelId: string
}

export function DiscordServerPinnedSection(props: {
  server: DiscordServerGroup
  serverKey: string
  renderChannelNode: (
    node: DiscordChannelNode,
    index: () => number
  ) => JSX.Element
  onReorder: (channelId: string, toIndex: number) => void
}) {
  const [draggingId, setDraggingId] = createSignal<string | null>(null)
  const [dropTarget, setDropTarget] = createSignal<{
    channelId: string
    placement: "before" | "after"
  } | null>(null)

  const clearDragState = () => {
    setDraggingId(null)
    setDropTarget(null)
  }

  const readPayload = (event: DragEvent): PinnedDragPayload | null => {
    const raw = event.dataTransfer?.getData(PINNED_DRAG_MIME)
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Partial<PinnedDragPayload>
        if (
          typeof parsed.serverKey === "string" &&
          typeof parsed.channelId === "string"
        ) {
          return {
            serverKey: parsed.serverKey,
            channelId: parsed.channelId,
          }
        }
      } catch {
        // Fall through to in-memory drag state.
      }
    }
    const active = draggingId()
    return active ? { serverKey: props.serverKey, channelId: active } : null
  }

  const computePlacement = (event: DragEvent): "before" | "after" => {
    const target = event.currentTarget as HTMLElement | null
    if (!target) return "before"
    const rect = target.getBoundingClientRect()
    if (rect.height <= 0) return "before"
    return event.clientY >= rect.top + rect.height / 2 ? "after" : "before"
  }

  return (
    <Show when={props.server.pinnedChannels.length > 0}>
      <div
        class="ditto-discord-pinned-group"
        role="group"
        aria-label={`Pinned channels in ${props.server.guildName}`}
        data-testid="discord-pinned-channels"
        data-discord-guild-id={props.server.guildId}
      >
        <div class="ditto-discord-pinned-header">
          <span class="ditto-discord-pinned-header-icon" aria-hidden="true">
            <Pin size={11} />
          </span>
          <span>Pinned</span>
          <span class="ditto-discord-pinned-count">
            {props.server.pinnedChannels.length}
          </span>
        </div>
        <For each={props.server.pinnedChannels}>
          {(node, index) => {
            const channelId = () => node.channel.id
            const canDrag = () => props.server.pinnedChannels.length > 1
            return (
              <div
                class={[
                  "ditto-discord-pinned-item",
                  {
                    "is-dragging": draggingId() === channelId(),
                    "is-drag-over-before":
                      dropTarget()?.channelId === channelId() &&
                      dropTarget()?.placement === "before",
                    "is-drag-over-after":
                      dropTarget()?.channelId === channelId() &&
                      dropTarget()?.placement === "after",
                  },
                ]}
                data-pinned-channel-id={channelId()}
                draggable={canDrag() ? "true" : "false"}
                onDragStart={(event) => {
                  if (!canDrag()) return
                  const selection = event.view?.getSelection()
                  if (selection && !selection.isCollapsed) return
                  setDraggingId(channelId())
                  if (event.dataTransfer) {
                    event.dataTransfer.effectAllowed = "move"
                    event.dataTransfer.setData(
                      PINNED_DRAG_MIME,
                      JSON.stringify({
                        serverKey: props.serverKey,
                        channelId: channelId(),
                      })
                    )
                    event.dataTransfer.setData(
                      pinnedDragServerMime(props.serverKey),
                      "1"
                    )
                    event.dataTransfer.setData("text/plain", channelId())
                  }
                }}
                onDragOver={(event) => {
                  const payload = readPayload(event)
                  if (payload) {
                    if (
                      payload.serverKey !== props.serverKey ||
                      payload.channelId === channelId()
                    ) {
                      return
                    }
                  } else {
                    const types = Array.from(event.dataTransfer?.types ?? [])
                    if (
                      !types.includes(PINNED_DRAG_MIME) ||
                      !types.includes(pinnedDragServerMime(props.serverKey))
                    ) {
                      return
                    }
                  }
                  event.preventDefault()
                  if (event.dataTransfer) {
                    event.dataTransfer.dropEffect = "move"
                  }
                  setDropTarget({
                    channelId: channelId(),
                    placement: computePlacement(event),
                  })
                }}
                onDragLeave={(event) => {
                  const current = event.currentTarget as HTMLElement | null
                  const related = event.relatedTarget as Node | null
                  if (current && related && current.contains(related)) return
                  if (dropTarget()?.channelId === channelId()) {
                    setDropTarget(null)
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  const payload = readPayload(event)
                  const placement =
                    dropTarget()?.channelId === channelId()
                      ? dropTarget()!.placement
                      : computePlacement(event)
                  clearDragState()
                  if (
                    !payload ||
                    payload.serverKey !== props.serverKey ||
                    payload.channelId === channelId()
                  ) {
                    return
                  }
                  const list = props.server.pinnedChannels
                  const fromIdx = list.findIndex(
                    (item) => item.channel.id === payload.channelId
                  )
                  const targetIdx = index()
                  if (fromIdx < 0 || targetIdx < 0) return
                  let toIdx = placement === "after" ? targetIdx + 1 : targetIdx
                  if (fromIdx < toIdx) toIdx -= 1
                  toIdx = Math.max(0, Math.min(list.length - 1, toIdx))
                  if (toIdx !== fromIdx) {
                    props.onReorder(payload.channelId, toIdx)
                  }
                }}
                onDragEnd={clearDragState}
              >
                {props.renderChannelNode(node, index)}
              </div>
            )
          }}
        </For>
      </div>
    </Show>
  )
}
