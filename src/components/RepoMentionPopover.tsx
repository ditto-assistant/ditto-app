import { For, Show } from "solid-js"
import { Lock, Server } from "lucide-solid"
import type { PromptContextMention } from "@/api/LLM"
import AppIcon from "@/components/apps/AppIcon"
import { Skeleton } from "@/components/ui/skeleton"
import { T } from "@/i18n"
import { SiGithub, SiGoogle } from "@/lib/brand-icons"

export type MentionOptionKind = "app" | "mcp_server" | "repository"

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
  visible: boolean
  selectedIndex: number
  onSelect: (item: MentionOption) => void
}

const groupLabel = (kind: MentionOptionKind) => {
  if (kind === "app") return <T>Apps</T>
  if (kind === "mcp_server") return <T>MCP servers</T>
  return <T>Repositories</T>
}

/**
 * Unified composer @ picker. The legacy filename is retained so downstream
 * imports and mocks do not churn while the surface expands beyond repos.
 */
export function RepoMentionPopover(props: RepoMentionPopoverProps) {
  return (
    <Show when={props.visible}>
      <div
        id="composer-mention-listbox"
        role="listbox"
        aria-label="Connected sources"
        data-repo-mention-popover
        class="absolute bottom-full left-0 right-0 z-50 mb-1 max-h-[300px] overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-lg"
      >
        <Show
          when={props.items.length > 0}
          fallback={
            <Show
              when={!props.isLoading}
              fallback={
                <div class="space-y-1 p-1.5" aria-label="Loading sources">
                  <For each={[0, 1, 2]}>
                    {() => <Skeleton class="h-8 w-full rounded-lg" />}
                  </For>
                </div>
              }
            >
              <div class="px-2.5 py-2 text-sm text-muted-foreground">
                <T>No matching connected sources</T>
              </div>
            </Show>
          }
        >
          <For each={props.items}>
            {(item, index) => (
              <>
                <Show
                  when={
                    index() === 0 ||
                    props.items[index() - 1]?.kind !== item.kind
                  }
                >
                  <div class="px-2 pb-1 pt-1.5 text-[10px] font-medium text-muted-foreground">
                    {groupLabel(item.kind)}
                  </div>
                </Show>
                <button
                  id={`composer-mention-option-${index()}`}
                  type="button"
                  role="option"
                  aria-selected={index() === props.selectedIndex}
                  tabindex={-1}
                  class={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors ${
                    index() === props.selectedIndex
                      ? "bg-primary/15 text-primary"
                      : "text-foreground hover:bg-muted/50"
                  }`}
                  onMouseDown={(event) => {
                    event.preventDefault()
                    props.onSelect(item)
                  }}
                >
                  <Show
                    when={item.iconKind}
                    fallback={
                      item.kind === "app" ? (
                        <AppIcon
                          url={item.iconUrl}
                          alt=""
                          class="h-5 w-5 rounded-md"
                        />
                      ) : (
                        <Server class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      )
                    }
                  >
                    <span class="relative h-5 w-5 shrink-0">
                      <Show
                        when={item.iconUrl}
                        fallback={
                          item.iconKind === "google" ? (
                            <SiGoogle class="h-5 w-5" aria-hidden="true" />
                          ) : (
                            <SiGithub class="h-5 w-5" aria-hidden="true" />
                          )
                        }
                      >
                        <AppIcon
                          url={item.iconUrl}
                          alt=""
                          class="h-5 w-5 rounded-md"
                        />
                        <span class="absolute -bottom-0.5 -right-0.5 flex h-2.5 w-2.5 items-center justify-center rounded-full bg-popover ring-1 ring-border">
                          <SiGithub class="h-2 w-2" aria-hidden="true" />
                        </span>
                      </Show>
                    </span>
                  </Show>
                  <span class="min-w-0 flex-1 truncate font-medium">
                    {item.label}
                  </span>
                  <span class="max-w-[45%] truncate text-[10px] text-muted-foreground">
                    {item.detail}
                  </span>
                  <Show when={item.private}>
                    <Lock class="h-3 w-3 shrink-0 text-amber-500/80" />
                  </Show>
                  <Show when={item.trailing}>
                    <span class="ml-auto shrink-0 text-[9px] text-muted-foreground">
                      {item.trailing}
                    </span>
                  </Show>
                </button>
              </>
            )}
          </For>
          <Show when={props.isLoading}>
            <div class="px-2.5 py-1.5 text-[10px] text-muted-foreground">
              <T>Loading more connected sources…</T>
            </div>
          </Show>
        </Show>
      </div>
    </Show>
  )
}
