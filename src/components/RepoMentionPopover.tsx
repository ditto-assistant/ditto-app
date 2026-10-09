import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { FileText, Lock, Search, Server, X } from "lucide-solid"
import { Portal } from "solid-js/web"
import type { PromptContextMention } from "@/api/LLM"
import AppIcon from "@/components/apps/AppIcon"
import { Skeleton } from "@/components/ui/skeleton"
import { msg, T, useT } from "@/i18n"
import { SiGithub, SiGoogle } from "@/lib/brand-icons"

export type MentionOptionKind =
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
  iconUrl?: string
  iconKind?: "github" | "google"
  displayLabel?: string
  private?: boolean
  trailing?: string
  contextMention?: PromptContextMention
}

interface RepoMentionPopoverProps {
  items: MentionOption[]
  isLoading: boolean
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
  const [sheetViewport, setSheetViewport] = createSignal({
    bottom: 0,
    height: 0,
    keyboardOpen: false,
  })

  createEffect(() => {
    if (!props.visible || props.mode !== "sheet") return
    const viewport = window.visualViewport
    const update = () => {
      const height = viewport?.height ?? window.innerHeight
      const bottom = Math.max(
        0,
        window.innerHeight - (viewport?.offsetTop ?? 0) - height
      )
      setSheetViewport({
        bottom,
        height,
        keyboardOpen:
          bottom > 100 ||
          (height < 500 && height < window.screen.height * 0.65),
      })
    }
    update()
    viewport?.addEventListener("resize", update)
    viewport?.addEventListener("scroll", update)
    window.addEventListener("resize", update)
    onCleanup(() => {
      viewport?.removeEventListener("resize", update)
      viewport?.removeEventListener("scroll", update)
      window.removeEventListener("resize", update)
    })
  })
  const options = (touch = false) => (
    <>
      <Show when={props.filesError}>
        <div class="px-3 py-2 text-sm text-destructive" role="status">
          <Show
            when={props.skillMode}
            fallback={<T>Some files could not be loaded.</T>}
          >
            <T>Skills could not be loaded.</T>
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
                  props.skillMode ? "Loading skills" : "Loading sources"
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
            <div class="px-3 py-5 text-center text-sm text-muted-foreground">
              <Show
                when={props.skillMode}
                fallback={<T>No matching files or connected sources</T>}
              >
                <T>No matching enabled skills for this Ditto</T>
              </Show>
            </div>
          </Show>
        }
      >
        <For each={props.items}>
          {(item, index) => (
            <>
              <Show
                when={
                  index() === 0 || props.items[index() - 1]?.kind !== item.kind
                }
              >
                <div class="px-2 pb-1 pt-2 text-[11px] font-medium text-muted-foreground">
                  <Show when={props.skillMode} fallback={groupLabel(item.kind)}>
                    <T>Use a skill</T>
                  </Show>
                </div>
              </Show>
              <button
                id={`composer-mention-option-${index()}`}
                type="button"
                role="option"
                aria-selected={index() === props.selectedIndex}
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
                  props.onSelect(item)
                }}
                onClick={() => touch && props.onSelect(item)}
              >
                <Show
                  when={item.iconKind}
                  fallback={
                    item.kind === "app" ? (
                      <AppIcon
                        url={item.iconUrl}
                        alt=""
                        class="h-6 w-6 rounded-md"
                      />
                    ) : item.kind === "artifact" ? (
                      <FileText class="h-5 w-5 shrink-0 text-muted-foreground" />
                    ) : (
                      <Server class="h-5 w-5 shrink-0 text-muted-foreground" />
                    )
                  }
                >
                  <span class="relative h-6 w-6 shrink-0">
                    <Show
                      when={item.iconUrl}
                      fallback={
                        item.iconKind === "google" ? (
                          <SiGoogle class="h-6 w-6" aria-hidden="true" />
                        ) : (
                          <SiGithub class="h-6 w-6" aria-hidden="true" />
                        )
                      }
                    >
                      <AppIcon
                        url={item.iconUrl}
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
                  <span class="block truncate font-medium">{item.label}</span>
                  <Show when={touch}>
                    <span class="block truncate text-xs text-muted-foreground">
                      {item.detail}
                    </span>
                  </Show>
                </span>
                <Show when={!touch}>
                  <span class="max-w-[45%] truncate text-[10px] text-muted-foreground">
                    {item.detail}
                  </span>
                </Show>
                <Show when={item.private}>
                  <Lock class="h-3.5 w-3.5 shrink-0 text-amber-500/80" />
                </Show>
                <Show when={item.trailing}>
                  <span class="ml-auto shrink-0 text-[10px] text-muted-foreground">
                    {item.trailing}
                  </span>
                </Show>
              </button>
            </>
          )}
        </For>
        <Show when={props.isLoading}>
          <div class="px-2.5 py-2 text-[11px] text-muted-foreground">
            <T>Loading more files and connected sources…</T>
          </div>
        </Show>
      </Show>
    </>
  )

  return (
    <Show when={props.visible}>
      <Show
        when={props.mode === "sheet"}
        fallback={
          <div
            id="composer-mention-listbox"
            role="listbox"
            aria-label={props.skillMode ? "Agent skills" : "Connected sources"}
            data-repo-mention-popover
            class="absolute bottom-full left-0 right-0 z-50 mb-1 max-h-[300px] overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-lg"
          >
            {options()}
          </div>
        }
      >
        <Portal mount={document.getElementById("modal-root") ?? document.body}>
          <div
            class="fixed inset-0 z-50 bg-background/50"
            aria-hidden="true"
            onClick={() => props.onClose?.()}
          />
          <section
            data-modal-root="true"
            data-repo-mention-popover
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-mention-title"
            class="fixed inset-x-0 z-50 flex flex-col rounded-t-2xl border-t border-border bg-popover shadow-xl"
            style={{
              bottom: `${sheetViewport().bottom}px`,
              "max-height": sheetViewport().keyboardOpen
                ? `${Math.max(0, sheetViewport().height - 12)}px`
                : "min(72dvh, 34rem)",
              "padding-bottom": sheetViewport().keyboardOpen
                ? "0px"
                : "env(safe-area-inset-bottom)",
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") props.onClose?.()
            }}
          >
            <div class="flex justify-center py-2" aria-hidden="true">
              <span class="h-1 w-9 rounded-full bg-border-strong" />
            </div>
            <header class="flex items-center gap-3 px-4 pb-3">
              <div class="min-w-0 flex-1">
                <h2
                  id="mobile-mention-title"
                  class="font-semibold text-foreground"
                >
                  <Show
                    when={props.skillMode}
                    fallback={<T>Attach a file or connected source</T>}
                  >
                    <T>Choose a skill</T>
                  </Show>
                </h2>
                <p class="text-xs text-muted-foreground">
                  <Show
                    when={props.skillMode}
                    fallback={
                      <T>Choose a file, app, or repository for this message.</T>
                    }
                  >
                    <T>
                      Load instructions for this Ditto. Add your request, then
                      send.
                    </T>
                  </Show>
                </p>
              </div>
              <button
                type="button"
                class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted active:bg-muted"
                aria-label={
                  props.skillMode
                    ? t(msg("Close skills"))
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
                    <T>Search skills</T>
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
                    if (event.key !== "Enter") return
                    const selected =
                      props.items[props.selectedIndex] ?? props.items[0]
                    if (!selected) return
                    event.preventDefault()
                    props.onSelect(selected)
                  }}
                  placeholder={
                    props.skillMode
                      ? t(msg("Search skills"))
                      : t(msg("Search files, apps, and repositories"))
                  }
                  class="h-11 w-full rounded-xl border border-border bg-input pl-9 pr-3 text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  ref={(element) => queueMicrotask(() => element.focus())}
                />
              </label>
            </div>
            <div
              id="composer-mention-listbox"
              role="listbox"
              aria-label={
                props.skillMode ? "Agent skills" : "Connected sources"
              }
              class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3"
            >
              {options(true)}
            </div>
          </section>
        </Portal>
      </Show>
    </Show>
  )
}
