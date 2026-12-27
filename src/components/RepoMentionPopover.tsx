import "@/components/shell/BotSidebar.css"
import { createEffect, createSignal, For, Show } from "solid-js"
import {
  Bot,
  ChevronDown,
  ChevronUp,
  FileText,
  Layers,
  Lock,
  Search,
  Server,
  User,
  Workflow,
  X,
} from "lucide-solid"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import type { ChatAgent } from "@/api/chatAgents"
import type { PromptContextMention } from "@/api/LLM"
import AppIcon from "@/components/apps/AppIcon"
import AgentAvatar from "@/components/shell/AgentAvatar"
import { Skeleton } from "@/components/ui/skeleton"
import { msg, T, useT } from "@/i18n"
import { SiGithub, SiGoogle, SiTwitter } from "@/lib/brand-icons"
import {
  computeMentionPopoverPosition,
  type RectLike,
} from "@/lib/chat/mentionPopoverPosition"

export type MentionOptionKind =
  | "agent"
  | "user"
  | "space"
  | "skill"
  | "app"
  | "mcp_server"
  | "repository"
  | "artifact"
  | "workflow"

export interface MentionOption {
  key: string
  kind: MentionOptionKind
  label: string
  detail: string
  token: string
  agent?: ChatAgent
  iconUrl?: string
  iconKind?: "github" | "google" | "x"
  displayLabel?: string
  private?: boolean
  trailing?: string
  contextMention?: PromptContextMention
  action?: "expand_apps" | "collapse_apps" | "more_apps"
  disabled?: boolean
}

interface RepoMentionPopoverProps {
  items: MentionOption[]
  isLoading: boolean
  agentCatalogPending?: boolean
  skillMode?: boolean
  filesError?: boolean
  onRetryFiles?: () => void
  visible: boolean
  selectedIndex: number
  onSelect: (item: MentionOption) => void
  mode?: "popover" | "sheet"
  query?: string
  onQueryChange?: (query: string) => void
  onClose?: () => void
}

const groupLabel = (kind: MentionOptionKind) => {
  if (kind === "agent") return <T>Agents</T>
  if (kind === "user") return <T>People</T>
  if (kind === "space") return <T>Spaces</T>
  if (kind === "skill") return <T>Use a skill</T>
  if (kind === "workflow") return <T>Run a workflow</T>
  if (kind === "artifact") return <T>Files</T>
  if (kind === "app") return <T>Apps</T>
  if (kind === "mcp_server") return <T>MCP servers</T>
  return <T>Repositories</T>
}

/**
 * Unified composer @ picker. The legacy filename is retained so downstream
 * imports and mocks do not churn while the surface expands beyond repos.
 */
export function RepoMentionPopover(props: RepoMentionPopoverProps) {
  const t = useT()
  let popoverEl: HTMLDivElement | undefined
  let listbox: HTMLDivElement | undefined
  let searchInput: HTMLInputElement | undefined
  const [popoverPlacement, setPopoverPlacement] = createSignal<
    "above" | "below"
  >("above")

  const collectHintRects = (container: HTMLElement): RectLike[] => {
    const rects: RectLike[] = []
    const candidates = container.querySelectorAll<HTMLElement>(
      [
        '[data-testid="prompt-suggestion-key"]',
        '[data-testid="prompt-suggestion-dismiss-key"]',
        "[data-prompt-suggestion-actions]:not([data-prompt-suggestion-idle])",
        ".composer-artifact-mentions",
        '[data-testid="composer-space-scope-chip"]',
        ".composer-attachments-tray",
        '[data-testid="composer-reply-banner"]',
      ].join(",")
    )
    for (const el of candidates) {
      if (el.closest("[data-prompt-suggestion-idle]")) continue
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) rects.push(rect)
    }
    return rects
  }

  createEffect(
    () => props.visible && props.mode !== "sheet",
    (open) => {
      if (!open) return
      let disposed = false
      let scheduled = false

      const updatePosition = () => {
        scheduled = false
        if (disposed || !popoverEl?.isConnected) return
        const row =
          popoverEl.offsetParent instanceof HTMLElement
            ? popoverEl.offsetParent
            : popoverEl.parentElement
        if (!row) return
        const rowRect = row.getBoundingClientRect()
        if (rowRect.width <= 0 && rowRect.height <= 0) return

        const composer = row.closest<HTMLElement>(".composer-form-body") ?? row
        const composerRect = composer.getBoundingClientRect()
        const input = row.querySelector<HTMLElement>(
          '[data-testid="chat-composer-textarea"], textarea'
        )
        const inputRect = input?.getBoundingClientRect() ?? null
        const hintRects = collectHintRects(composer)

        const header = document.querySelector<HTMLElement>(".shell-header")
        const headerRect = header?.getBoundingClientRect()
        const safeTop =
          headerRect && headerRect.height > 0 && headerRect.bottom < rowRect.top
            ? Math.max(8, Math.ceil(headerRect.bottom) + 8)
            : 8

        const viewportHeight =
          window.visualViewport?.height ?? window.innerHeight
        const viewportWidth = window.visualViewport?.width ?? window.innerWidth

        const pos = computeMentionPopoverPosition({
          rowRect,
          composerRect,
          inputRect,
          hintRects,
          viewportWidth,
          viewportHeight,
          safeTop,
        })

        setPopoverPlacement(pos.placement)
        popoverEl.style.left = `${pos.leftPx}px`
        popoverEl.style.right = "auto"
        popoverEl.style.width = `${pos.widthPx}px`
        popoverEl.style.maxHeight = `${pos.maxHeightPx}px`
        popoverEl.style.marginTop = "0px"
        popoverEl.style.marginBottom = "0px"
        if (pos.placement === "above" && pos.bottomPx !== undefined) {
          popoverEl.style.bottom = `${pos.bottomPx}px`
          popoverEl.style.top = "auto"
        } else if (pos.topPx !== undefined) {
          popoverEl.style.top = `${pos.topPx}px`
          popoverEl.style.bottom = "auto"
        }
      }

      const schedulePosition = () => {
        if (scheduled || disposed) return
        scheduled = true
        queueMicrotask(updatePosition)
      }

      const resizeObserver =
        typeof ResizeObserver === "undefined"
          ? undefined
          : new ResizeObserver(schedulePosition)
      const mutationObserver =
        typeof MutationObserver === "undefined"
          ? undefined
          : new MutationObserver((records) => {
              const affectsAnchor = records.some(
                (record) => !popoverEl?.contains(record.target)
              )
              if (affectsAnchor) schedulePosition()
            })

      queueMicrotask(() => {
        if (disposed || !popoverEl?.isConnected) return
        // The composer row is the positioned parent. Reading offsetParent
        // here would flush styles during keydown, then again after placement.
        // A newly observed row reports its initial size before the first paint.
        const parent = popoverEl.parentElement
        const anchored = parent?.classList.contains("composer-message-box-row")
        const row = anchored
          ? parent
          : popoverEl.offsetParent instanceof HTMLElement
            ? popoverEl.offsetParent
            : parent
        if (!resizeObserver || !anchored) schedulePosition()
        const composer = row?.closest<HTMLElement>(".composer-form-body") ?? row
        if (resizeObserver) {
          if (row) resizeObserver.observe(row)
          if (composer && composer !== row) resizeObserver.observe(composer)
        }
        if (mutationObserver && composer) {
          mutationObserver.observe(composer, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: [
              "data-prompt-suggestion-idle",
              "hidden",
              "class",
              "style",
            ],
          })
        }
      })
      window.addEventListener("resize", schedulePosition, { passive: true })
      window.visualViewport?.addEventListener("resize", schedulePosition, {
        passive: true,
      })
      window.addEventListener("scroll", schedulePosition, {
        passive: true,
        capture: true,
      })

      return () => {
        disposed = true
        resizeObserver?.disconnect()
        mutationObserver?.disconnect()
        window.removeEventListener("resize", schedulePosition)
        window.visualViewport?.removeEventListener("resize", schedulePosition)
        window.removeEventListener("scroll", schedulePosition, true)
      }
    }
  )
  let lastListbox: HTMLElement | undefined
  createEffect(
    () => (props.visible ? props.items[props.selectedIndex]?.key : undefined),
    (key) => {
      if (!key) {
        lastListbox = undefined
        return
      }
      // The keyed rows settle after this effect. Scroll only the picker, so an
      // expanded app list cannot move the conversation or the composer.
      queueMicrotask(() => {
        if (
          !listbox?.isConnected ||
          props.items[props.selectedIndex]?.key !== key
        )
          return
        // A newly mounted list starts at the top. Avoid measuring the first
        // option before paint, but still scroll on subsequent keyboard moves.
        const first = lastListbox !== listbox
        lastListbox = listbox
        if (first && props.selectedIndex === 0 && !props.filesError) return
        const option = listbox.querySelector<HTMLElement>(
          `#composer-mention-option-${props.selectedIndex}`
        )
        if (!option) return
        const bounds = listbox.getBoundingClientRect()
        const row = option.getBoundingClientRect()
        if (row.bottom > bounds.bottom)
          listbox.scrollTop += row.bottom - bounds.bottom
        else if (row.top < bounds.top) listbox.scrollTop -= bounds.top - row.top
      })
    }
  )
  /** Nothing to list before a search narrows it, so "no matching" is wrong. */
  const emptySkillCatalog = () =>
    Boolean(props.skillMode) && !props.query?.trim() && props.items.length === 0
  const options = (touch = false) => (
    <>
      <Show when={props.filesError}>
        <div class="px-3 py-2 text-sm text-destructive" role="status">
          <Show
            when={props.skillMode}
            fallback={<T>Some files could not be loaded.</T>}
          >
            <T>Some skills or workflows could not be loaded.</T>
          </Show>{" "}
          <button
            type="button"
            class="min-h-11 underline focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => props.onRetryFiles?.()}
          >
            <T>Retry</T>
          </button>
        </div>
      </Show>
      <Show
        when={props.items.length > 0}
        fallback={
          <Show
            when={!props.isLoading}
            fallback={
              <div
                class="space-y-1 p-1.5"
                aria-label={
                  props.skillMode
                    ? "Loading skills and workflows"
                    : "Loading sources"
                }
              >
                <For each={[0, 1, 2]}>
                  {() => (
                    <Skeleton
                      class={
                        touch
                          ? "h-12 w-full rounded-lg"
                          : "h-8 w-full rounded-lg"
                      }
                    />
                  )}
                </For>
              </div>
            }
          >
            {/* Without a query, a failed load says nothing about what exists.
                The error above already covers it. */}
            <Show when={!emptySkillCatalog() || !props.filesError}>
              <div class="px-3 py-5 text-center text-sm text-muted-foreground">
                <Show
                  when={props.skillMode}
                  fallback={<T>No matching files or connected sources</T>}
                >
                  <Show
                    when={emptySkillCatalog()}
                    fallback={<T>No matching skills or workflows</T>}
                  >
                    <p class="font-medium text-foreground">
                      <T>No skills or workflows ready to use</T>
                    </p>
                    <p class="mt-1 text-xs">
                      <T>
                        Add or turn them on in Settings › Skills or Settings ›
                        Workflows.
                      </T>
                    </p>
                  </Show>
                </Show>
              </div>
            </Show>
          </Show>
        }
      >
        {/* Keep the pressed agent row mounted when the catalog replaces sidebar records. */}
        <For
          each={props.items}
          keyed={(entry) => (entry.kind === "agent" ? entry.key : entry)}
        >
          {(item, index) => (
            <>
              <Show
                when={
                  index() === 0 ||
                  props.items[index() - 1]?.kind !== item().kind
                }
              >
                <div class="px-2 pb-1 pt-2 text-[11px] font-medium text-muted-foreground">
                  {groupLabel(item().kind)}
                </div>
              </Show>
              <button
                id={`composer-mention-option-${index()}`}
                type="button"
                role="option"
                aria-selected={
                  index() === props.selectedIndex ? "true" : "false"
                }
                aria-disabled={item().disabled ? "true" : undefined}
                tabindex={touch ? 0 : -1}
                class={`flex w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm transition-colors ${
                  touch ? "min-h-12 py-2" : "py-1.5"
                } ${
                  index() === props.selectedIndex
                    ? "bg-primary/15 text-primary"
                    : "text-foreground hover:bg-muted/50 active:bg-muted"
                }`}
                onMouseDown={(event) => {
                  if (touch) return
                  event.preventDefault()
                  if (!item().disabled) props.onSelect(item())
                }}
                onClick={() => {
                  if (!touch || item().disabled) return
                  props.onSelect(item())
                  if (item().action) searchInput?.focus({ preventScroll: true })
                }}
              >
                <Show
                  when={item().iconKind}
                  fallback={
                    item().action === "collapse_apps" ? (
                      <ChevronUp class="h-4 w-4 shrink-0" aria-hidden="true" />
                    ) : item().action ? (
                      <ChevronDown
                        class="h-4 w-4 shrink-0"
                        aria-hidden="true"
                      />
                    ) : item().kind === "agent" ? (
                      <Show
                        when={item().agent}
                        fallback={
                          <Bot
                            class="h-5 w-5 shrink-0 text-primary"
                            aria-hidden="true"
                          />
                        }
                      >
                        {(agent) => <AgentAvatar agent={agent()} size={24} />}
                      </Show>
                    ) : item().kind === "user" ? (
                      <User
                        class="h-5 w-5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    ) : item().kind === "space" ? (
                      <Layers
                        class="h-5 w-5 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                    ) : item().kind === "app" ? (
                      <AppIcon
                        url={item().iconUrl}
                        alt=""
                        class="h-6 w-6 rounded-md"
                      />
                    ) : item().kind === "workflow" ? (
                      <Workflow
                        class="h-5 w-5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    ) : item().kind === "skill" ||
                      item().kind === "artifact" ? (
                      <FileText
                        class="h-5 w-5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    ) : (
                      <Server
                        class="h-5 w-5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    )
                  }
                >
                  <span class="relative h-6 w-6 shrink-0">
                    <Show
                      when={item().iconUrl}
                      fallback={
                        item().iconKind === "google" ? (
                          <SiGoogle class="h-6 w-6" aria-hidden="true" />
                        ) : item().iconKind === "x" ? (
                          <SiTwitter class="h-6 w-6" aria-hidden="true" />
                        ) : (
                          <SiGithub class="h-6 w-6" aria-hidden="true" />
                        )
                      }
                    >
                      <AppIcon
                        url={item().iconUrl}
                        alt=""
                        class="h-6 w-6 rounded-md"
                      />
                      <span class="absolute -bottom-0.5 -right-0.5 flex h-3 w-3 items-center justify-center rounded-full bg-popover ring-1 ring-border">
                        <SiGithub class="h-2.5 w-2.5" aria-hidden="true" />
                      </span>
                    </Show>
                  </span>
                </Show>
                <span class="min-w-0 flex-1">
                  <span class="block truncate font-medium">{item().label}</span>
                  <Show when={touch}>
                    <span class="block truncate text-xs text-muted-foreground">
                      {item().detail}
                    </span>
                  </Show>
                </span>
                <Show when={!touch}>
                  <span class="max-w-[45%] truncate text-[10px] text-muted-foreground">
                    {item().detail}
                  </span>
                </Show>
                <Show when={item().private}>
                  <Lock class="h-3.5 w-3.5 shrink-0 text-amber-500/80" />
                </Show>
                <Show when={item().trailing}>
                  <span class="ml-auto shrink-0 text-[10px] text-muted-foreground">
                    {item().trailing}
                  </span>
                </Show>
              </button>
            </>
          )}
        </For>
        <Show when={props.isLoading}>
          <div class="px-2.5 py-2 text-[11px] text-muted-foreground">
            <Show
              when={props.skillMode}
              fallback={<T>Loading more files and connected sources…</T>}
            >
              <T>Loading more skills and workflows…</T>
            </Show>
          </div>
        </Show>
      </Show>
    </>
  )

  const footerHint = () => (
    <div
      data-testid="composer-mention-footer-hint"
      class="shrink-0 border-t border-border/60 bg-muted/25 px-3 py-1.5 text-[11px] text-muted-foreground"
      onMouseDown={(event) => {
        event.preventDefault()
      }}
    >
      <Show
        when={props.skillMode}
        fallback={
          <T>
            Use / for skills and workflows · @ for apps, files, and workflows
          </T>
        }
      >
        <T>Use @ for apps, files, and workflows · / for skills and workflows</T>
      </Show>
    </div>
  )

  return (
    <Show when={props.visible}>
      <Show
        when={props.mode === "sheet"}
        fallback={
          <div
            ref={(element) => {
              popoverEl = element
            }}
            data-repo-mention-popover
            data-popover-placement={popoverPlacement()}
            style={{
              // Reserve room above the composer so new groups do not move the
              // first agent away from the pointer. Positioning caps maxHeight.
              height:
                !props.query &&
                (props.agentCatalogPending ||
                  (props.isLoading && props.items[0]?.kind === "agent"))
                  ? "320px"
                  : undefined,
            }}
            class="absolute bottom-full left-0 right-0 z-50 mb-2 flex max-h-[320px] flex-col overflow-hidden rounded-xl border border-border bg-popover shadow-lg"
          >
            <div
              id="composer-mention-listbox"
              ref={(element) => {
                listbox = element
              }}
              role="listbox"
              aria-label={
                props.skillMode ? "Skills and workflows" : "Connected sources"
              }
              class="min-h-0 flex-1 overflow-y-auto p-1"
            >
              {options()}
            </div>
            {footerHint()}
          </div>
        }
      >
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) props.onClose?.()
          }}
        >
          <DialogContent
            hideCloseButton
            data-repo-mention-popover
            class="flex flex-col overflow-hidden p-0 sm:max-w-lg"
            aria-labelledby="mobile-mention-title"
          >
            <header class="flex items-center gap-3 px-4 pb-3">
              <div class="min-w-0 flex-1">
                <DialogTitle
                  id="mobile-mention-title"
                  class="font-semibold text-foreground"
                >
                  <Show
                    when={props.skillMode}
                    fallback={<T>Attach a file or connected source</T>}
                  >
                    <T>Choose a skill or workflow</T>
                  </Show>
                </DialogTitle>
                <p class="text-xs text-muted-foreground">
                  <Show
                    when={props.skillMode}
                    fallback={
                      <T>Choose a file, app, or repository for this message.</T>
                    }
                  >
                    <T>
                      Load instructions for this Ditto or start a saved
                      workflow.
                    </T>
                  </Show>
                </p>
              </div>
              <button
                type="button"
                class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted active:bg-muted"
                aria-label={
                  props.skillMode
                    ? t(msg("Close skills and workflows"))
                    : t(msg("Close connected sources"))
                }
                onClick={() => props.onClose?.()}
              >
                <X class="h-5 w-5" />
              </button>
            </header>
            <div class="px-4 pb-2">
              <label class="relative block">
                <span class="sr-only">
                  <Show
                    when={props.skillMode}
                    fallback={<T>Search connected sources</T>}
                  >
                    <T>Search skills and workflows</T>
                  </Show>
                </span>
                <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="search"
                  value={props.query ?? ""}
                  onInput={(event) =>
                    props.onQueryChange?.(event.currentTarget.value)
                  }
                  onKeyDown={(event) => {
                    if (
                      event.key !== "Enter" ||
                      event.isComposing ||
                      event.keyCode === 229
                    )
                      return
                    const selected =
                      props.items[props.selectedIndex] ?? props.items[0]
                    if (!selected) return
                    event.preventDefault()
                    props.onSelect(selected)
                  }}
                  placeholder={
                    props.skillMode
                      ? t(msg("Search skills and workflows"))
                      : t(msg("Search files, apps, and repositories"))
                  }
                  class="h-11 w-full rounded-xl border border-border bg-input pl-9 pr-3 text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  ref={(element) => {
                    searchInput = element
                    queueMicrotask(() => element.focus())
                  }}
                />
              </label>
            </div>
            <div
              id="composer-mention-listbox"
              ref={(element) => {
                listbox = element
              }}
              role="listbox"
              aria-label={
                props.skillMode ? "Skills and workflows" : "Connected sources"
              }
              class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3"
            >
              {options(true)}
            </div>
            {footerHint()}
          </DialogContent>
        </Dialog>
      </Show>
    </Show>
  )
}
