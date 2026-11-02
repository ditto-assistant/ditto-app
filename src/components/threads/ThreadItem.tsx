import {
  Archive,
  Bot,
  LoaderCircle,
  Pin,
  Plug2,
  Server,
  SquarePen,
} from "@/components/shell/AppIcons"
import { Show } from "solid-js"
import type { Session } from "@/api/sessions"
import { inferenceHarnessLabel } from "@/api/sessions"
import { isPlaceholderThreadTitle } from "@/lib/threadTitleDisplay"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { msg, T, useT } from "@/i18n"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

interface ThreadItemProps {
  session: Session
  isActive: boolean
  /** Visual variant; "external" swaps the default Bot icon for a Plug2 glyph. Defaults to "chat". */
  variant?: "chat" | "external"
  /**
   * Rendered instead of `session.title` when supplied. Connector folders use
   * it to tell apart threads that share a name (see connectorThreadTitles.ts);
   * the session itself is never mutated.
   */
  displayTitle?: string
  compact?: boolean
  disabled?: boolean
  /** True while this agent's session has a live (local or background) stream. */
  streaming?: boolean
  /** Number of follow-ups queued behind the running stream for this agent. */
  queuedCount?: number
  /** When true (read-only graph: Viewer role, subscribed KG), the pin and archive
   *  actions are hidden. The row itself remains fully interactive (click-to-open,
   *  keyboard navigation). */
  readOnly?: boolean
  /** Rendered as "<Agent name> · <date>" under a thread nested in a folder. */
  subtitlePrefix?: string
  /** When set, a write icon starts a new thread in this row's agent. */
  onNewThread?: () => void
  /** Accessible label for the write icon (e.g. "New thread in Work"). */
  newThreadLabel?: string
  /** Extra trailing controls (the agent actions menu) rendered after Archive. */
  actions?: JSX.Element
  onSwitch: () => void
  onTogglePinned: () => void
  onArchive: () => void
}

/**
 * Sidebar subtitle for an agent's background-stream state: "Streaming",
 * "N queued", "Streaming, N queued", or null when the agent is idle (callers
 * fall back to their default subtitle — a timestamp / "All conversations").
 */
export function agentStreamSubtitle(
  streaming: boolean,
  queuedCount: number
): string | null {
  const parts: string[] = []
  if (streaming) parts.push("Streaming")
  if (queuedCount > 0) parts.push(`${queuedCount} queued`)
  return parts.length ? parts.join(", ") : null
}

/**
 * Wraps an agent's icon with a spinning badge (while streaming) and a small
 * queued-count pill. Shared by ThreadItem and the Main Agent row so both render
 * background-stream state identically.
 */
export function AgentIconBadge(props: {
  streaming?: boolean
  queuedCount?: number
  compact?: boolean
  children: JSX.Element
}) {
  return (
    <div class="relative flex-shrink-0">
      {props.children}
      <Show when={props.streaming}>
        <LoaderCircle
          class="absolute -bottom-1 -right-1 h-3 w-3 animate-spin text-primary"
          aria-hidden="true"
        />
      </Show>
      <Show when={props.compact && (props.queuedCount ?? 0) > 0}>
        <span
          class="absolute -top-1.5 -right-1.5 min-w-3.5 rounded-full bg-primary px-1 text-center text-[9px] font-semibold leading-[14px] text-primary-foreground"
          aria-hidden="true"
        >
          {props.queuedCount}
        </span>
      </Show>
    </div>
  )
}

export function ThreadItem(props: ThreadItemProps) {
  const t = useT()

  /** Brand key for a connector-backed external thread, else undefined. */
  const brandKey = (): string | undefined =>
    props.session.metadata?.logoKey || props.session.metadata?.provider

  const isRouterSession = () =>
    props.session.threadKind === "router_session" ||
    (props.session.threadKind !== "main" &&
      !!props.session.metadata?.inference?.session)
  const isMCPSession = () => props.session.threadKind === "mcp_session"

  const formatDate = (dateStr: string) => {
    const date = new Date(dateStr)
    const now = new Date()
    const diffMs = now.getTime() - date.getTime()
    const diffMins = Math.floor(diffMs / (1000 * 60))
    if (diffMins < 1) return t(msg("Just now"))
    if (diffMins < 60) return t(msg("{{n}}m ago"), { n: diffMins })
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
    if (diffHours < 24) return t(msg("{{n}}h ago"), { n: diffHours })
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24))
    if (diffDays === 1) return t(msg("Yesterday"))
    if (diffDays < 7) return t(msg("{{n}}d ago"), { n: diffDays })
    return date.toLocaleDateString()
  }

  /**
   * Disambiguated label when the caller supplied one, else the thread's title.
   *
   * A writer default ("New Thread") is never shown: it is not a name the user
   * or a model chose, and it reads as one. These V1 rows have no shimmer, so a
   * thread still waiting on its title falls through to the "Untitled Agent"
   * label the three call sites below already supply for an empty label.
   */
  const label = () => {
    if (props.displayTitle) return props.displayTitle
    return isPlaceholderThreadTitle(props.session.title)
      ? ""
      : props.session.title
  }

  const streamSubtitle = () =>
    agentStreamSubtitle(!!props.streaming, props.queuedCount ?? 0)

  // Inference-endpoint threads: the endpoint's main thread says so, and a
  // coding-agent session names the harness that drove it (Claude Code, Codex).
  const inferenceSubtitle = (): string | null => {
    const inference = props.session.metadata?.inference
    if (!inference) return null
    if (!inference.session) return t(msg("Main thread"))
    const harness = inferenceHarnessLabel(inference.harness)
    // A cloud session restored from a teleport capsule says so up front.
    if (inference.teleport?.capsuleId) {
      const teleported = t(msg("Teleported"))
      return harness ? `${teleported} · ${harness}` : teleported
    }
    return harness || null
  }

  const idleSubtitle = () => {
    const date = formatDate(props.session.updatedAt)
    const prefix = props.subtitlePrefix ?? inferenceSubtitle()
    return prefix ? `${prefix} · ${date}` : date
  }

  const renderItem = () => (
    <div
      class={cn(
        "group relative flex items-center cursor-pointer transition-colors rounded-md",
        "hover:bg-muted/60",
        props.compact
          ? "m-auto h-10 w-10 justify-center px-0 py-0"
          : "gap-2 px-3 py-2.5",
        props.isActive && "bg-muted ring-1 ring-border",
        props.disabled &&
          "cursor-not-allowed opacity-45 grayscale hover:bg-transparent"
      )}
      onClick={() => {
        if (props.disabled) return
        props.onSwitch()
      }}
      role="button"
      tabindex={props.disabled ? -1 : 0}
      onKeyDown={(e) => {
        if (props.disabled) return
        if (e.key === "Enter") props.onSwitch()
      }}
      aria-current={props.isActive ? "true" : undefined}
      aria-disabled={props.disabled ? "true" : undefined}
      aria-label={label() || t(msg("Untitled Agent"))}
    >
      <AgentIconBadge
        streaming={props.streaming}
        queuedCount={props.queuedCount}
        compact={props.compact}
      >
        <Show
          when={
            isRouterSession() || isMCPSession() || props.variant === "external"
          }
          fallback={
            <Bot
              class={cn(
                props.compact ? "h-[18px] w-[18px]" : "h-3.5 w-3.5",
                "text-muted-foreground",
                props.isActive && "text-primary"
              )}
            />
          }
        >
          {/* Connector-backed threads (Telegram, Slack, …) show their brand mark;
              other external threads keep the generic plug. */}
          <Show
            when={!isRouterSession() && !isMCPSession() && brandKey()}
            fallback={
              <Show
                when={isRouterSession()}
                fallback={
                  <Plug2
                    aria-label={isMCPSession() ? "MCP session" : undefined}
                    class={cn(
                      props.compact ? "h-[18px] w-[18px]" : "h-3.5 w-3.5",
                      "text-primary/80",
                      props.isActive && "text-primary"
                    )}
                  />
                }
              >
                {/* Inference-endpoint threads: identified by metadata.inference,
                    never by their (renameable) title. */}
                <Server
                  aria-label="Router session"
                  class={cn(
                    props.compact ? "h-[18px] w-[18px]" : "h-3.5 w-3.5",
                    "text-primary/80",
                    props.isActive && "text-primary"
                  )}
                />
              </Show>
            }
          >
            {(key) => (
              <ConnectorLogo
                logoKey={key()}
                size={props.compact ? 18 : 14}
                // No aria-label: ConnectorLogo derives "<provider> logo" itself,
                // which avoids a translatable string whose only variable part is
                // an untranslatable brand name.
                provider={props.session.metadata?.connector ?? key()}
              />
            )}
          </Show>
        </Show>
      </AgentIconBadge>
      <Show when={!props.compact}>
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-1.5 min-w-0">
            <span
              class={cn(
                "text-sm truncate",
                props.isActive && "font-medium text-foreground"
              )}
            >
              {label() || <T>Untitled Agent</T>}
            </span>
            <Show when={(props.queuedCount ?? 0) > 0}>
              <span class="shrink-0 rounded-full bg-primary/15 px-1.5 text-[10px] font-semibold leading-4 text-primary">
                {props.queuedCount}
              </span>
            </Show>
          </div>
          <div
            class={cn(
              "text-xs",
              streamSubtitle() ? "text-primary" : "text-muted-foreground"
            )}
          >
            {streamSubtitle() ?? idleSubtitle()}
          </div>
        </div>
      </Show>
      <Show when={!props.readOnly}>
        <div
          class={cn(
            "flex shrink-0 gap-0.5 transition-opacity",
            props.compact && "hidden",
            !props.compact &&
              "md:pointer-events-none md:opacity-0 md:group-hover:pointer-events-auto md:group-hover:opacity-100 md:group-focus-within:pointer-events-auto md:group-focus-within:opacity-100"
          )}
        >
          <Show when={props.onNewThread}>
            {(onNewThread) => (
              <Button
                variant="ghost"
                size="icon"
                class="h-6 w-6 text-muted-foreground hover:text-foreground"
                disabled={props.disabled}
                onClick={(e) => {
                  e.stopPropagation()
                  if (props.disabled) return
                  onNewThread()()
                }}
                aria-label={props.newThreadLabel ?? t(msg("New thread"))}
                title={props.newThreadLabel ?? t(msg("New thread"))}
              >
                <SquarePen class="h-3 w-3" />
              </Button>
            )}
          </Show>
          <Button
            variant="ghost"
            size="icon"
            class={cn(
              "h-6 w-6 text-muted-foreground hover:text-foreground",
              props.session.pinned && "text-primary hover:text-primary"
            )}
            disabled={props.disabled}
            onClick={(e) => {
              e.stopPropagation()
              if (props.disabled) return
              props.onTogglePinned()
            }}
            aria-label={
              props.session.pinned ? t(msg("Unpin agent")) : t(msg("Pin agent"))
            }
            title={
              props.session.pinned ? t(msg("Unpin agent")) : t(msg("Pin agent"))
            }
          >
            <Pin
              class={cn("h-3 w-3", props.session.pinned && "fill-current")}
            />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            class="h-6 w-6 text-muted-foreground hover:text-foreground"
            disabled={props.disabled}
            onClick={(e) => {
              e.stopPropagation()
              if (props.disabled) return
              props.onArchive()
            }}
            aria-label={t(msg("Archive agent"))}
            title={t(msg("Archive agent"))}
          >
            <Archive class="h-3 w-3" />
          </Button>
          {props.actions}
        </div>
      </Show>
    </div>
  )

  return (
    <Show when={props.compact} fallback={renderItem()}>
      <Tooltip placement="right">
        <TooltipTrigger asChild>{renderItem()}</TooltipTrigger>
        <TooltipContent side="right" gapSize={8}>
          {label() || <T>Untitled Agent</T>}
        </TooltipContent>
      </Tooltip>
    </Show>
  )
}
