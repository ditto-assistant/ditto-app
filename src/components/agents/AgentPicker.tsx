import { Check, ChevronDown, ChevronRight, Minus, Search } from "lucide-solid"
import {
  type Accessor,
  createMemo,
  createSignal,
  For,
  type JSX,
  Show,
} from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import {
  type AgentPickerGroup,
  type AgentPickerItem,
  buildAgentPickerGroups,
  filterAgentPickerGroups,
  groupSelectionState,
  summarizeAgentSelection,
} from "@/components/agents/agentPickerGroups"
import { MAIN_AGENT_ID } from "@/components/threads/agentFolders"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { modalPortalMount } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { useChatAgents } from "@/hooks/useChatAgents"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"

/** Lists this long start every group collapsed; shorter ones open everything. */
const EXPAND_ALL_UP_TO = 8
/** Endpoint groups up to this size stay open even in a long list. */
const EXPAND_ENDPOINTS_UP_TO = 5

interface AgentPickerBaseProps {
  /** Agent ids never offered (the agent being moved, for instance). */
  exclude?: readonly string[]
  /** Offer the Main agent (default true). */
  includeMain?: boolean
  /** Offer inference endpoint agents (default true). */
  includeEndpoints?: boolean
  /** Trigger text while nothing is selected. */
  placeholder?: string
  disabled?: boolean
  id?: string
  class?: string
  "aria-label"?: string
  /**
   * Agents to choose from. Defaults to the active graph's agents
   * (`useChatAgents`); pass a list when the caller already filtered one.
   */
  agents?: readonly ChatAgent[]
}

export type AgentPickerProps = AgentPickerBaseProps &
  (
    | { mode: "single"; value: string; onChange: (agentId: string) => void }
    | {
        mode: "multi"
        value: readonly string[]
        onChange: (agentIds: string[]) => void
      }
  )

/**
 * The sidebar's thread list is the only surface allowed to render every chat
 * agent flat; settings dialogs that are not under a `ThreadProvider` (or
 * tests) still get a picker, grouped from the agents alone.
 */
function useSessionsIfAvailable(): Accessor<Session[]> {
  try {
    return useThreads().sessions
  } catch {
    return () => []
  }
}

/**
 * One picker for everywhere the app chooses among chat agents (CONTRACT R2.3).
 * The trigger summarises the selection; the popover holds a search box and
 * collapsible groups: Main agent · Inference endpoints · Ditto agents · one
 * group per chat app, so a Telegram account with hundreds of chats is one row
 * ("All Telegram chats") until expanded. `multi` adds tri-state group
 * checkboxes; `single` closes on pick.
 */
export function AgentPicker(props: AgentPickerProps) {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const [query, setQuery] = createSignal("")
  // Manual expand / collapse per group key; unset falls back to the default.
  const [toggled, setToggled] = createSignal<Record<string, boolean>>({})
  // Assigned through callback refs below (a bare `ref={x}` reads as unassigned to lint).
  let listRef: HTMLDivElement | undefined = undefined
  let searchRef: HTMLInputElement | undefined = undefined

  const agentsQuery = useChatAgents({ enabled: () => !props.agents })
  const agents = (): readonly ChatAgent[] =>
    props.agents ??
    (agentsQuery.isSuccess ? (agentsQuery.data?.agents ?? []) : [])
  const sessions = useSessionsIfAvailable()

  const groups = createMemo(() =>
    buildAgentPickerGroups(agents(), sessions(), {
      exclude: props.exclude,
      includeMain: props.includeMain,
      includeEndpoints: props.includeEndpoints,
    })
  )
  const totalItems = createMemo(() =>
    groups().reduce((sum, group) => sum + group.items.length, 0)
  )

  const groupLabels = () => ({
    main: t(msg("Main agent")),
    endpoints: t(msg("Inference endpoints")),
    ditto: t(msg("Ditto agents")),
  })
  const groupLabel = (group: AgentPickerGroup): string =>
    group.kind === "app" ? group.label : groupLabels()[group.kind]
  const itemLabel = (item: AgentPickerItem): string =>
    item.id === MAIN_AGENT_ID
      ? t(msg("Main agent"))
      : item.name || t(msg("Untitled agent"))

  const searching = () => query().trim().length > 0
  const visibleGroups = createMemo(() =>
    filterAgentPickerGroups(groups(), query(), groupLabels())
  )

  const defaultExpanded = (group: AgentPickerGroup): boolean => {
    if (group.kind === "main") return true
    if (totalItems() <= EXPAND_ALL_UP_TO) return true
    return (
      group.kind === "endpoints" && group.items.length <= EXPAND_ENDPOINTS_UP_TO
    )
  }
  // While searching every group that still has a match is open, so the hits
  // are visible without a click.
  const isExpanded = (group: AgentPickerGroup): boolean =>
    searching() ? true : (toggled()[group.key] ?? defaultExpanded(group))
  const toggleGroup = (group: AgentPickerGroup) =>
    setToggled((prev) => ({ ...prev, [group.key]: !isExpanded(group) }))

  const selectedIds = createMemo<string[]>(() =>
    props.mode === "single"
      ? props.value
        ? [props.value]
        : []
      : [...props.value]
  )
  const selectedSet = createMemo(() => new Set(selectedIds()))
  const isSelected = (id: string) => selectedSet().has(id)

  const emitMulti = (ids: string[]) => {
    if (props.mode === "multi") props.onChange(ids)
  }
  const pickItem = (item: AgentPickerItem) => {
    if (props.mode === "single") {
      props.onChange(item.id)
      setOpen(false)
      return
    }
    emitMulti(
      isSelected(item.id)
        ? selectedIds().filter((id) => id !== item.id)
        : [...selectedIds(), item.id]
    )
  }
  const toggleGroupSelection = (group: AgentPickerGroup) => {
    const state = groupSelectionState(group, selectedSet())
    const groupIds = new Set(group.items.map((item) => item.id))
    if (state === "all") {
      emitMulti(selectedIds().filter((id) => !groupIds.has(id)))
      return
    }
    const next = [...selectedIds()]
    for (const item of group.items) if (!isSelected(item.id)) next.push(item.id)
    emitMulti(next)
  }

  const summary = createMemo(() =>
    summarizeAgentSelection(groups(), selectedIds())
  )
  const triggerText = (): string => {
    const current = summary()
    switch (current.kind) {
      case "none":
        return (
          props.placeholder ??
          (props.mode === "multi"
            ? t(msg("Choose agents"))
            : t(msg("Choose an agent")))
        )
      case "main":
        return t(msg("Main agent"))
      case "agent":
        return current.name || t(msg("Untitled agent"))
      case "group":
        switch (current.group.kind) {
          case "app":
            return t(msg("All {{app}} chats ({{count}})"), {
              app: current.group.label,
              count: current.count,
            })
          case "endpoints":
            return t(msg("All inference endpoints ({{count}})"), {
              count: current.count,
            })
          default:
            return t(msg("All Ditto agents ({{count}})"), {
              count: current.count,
            })
        }
      case "count":
        return t(msg("{{count}} agents"), { count: current.count })
    }
  }

  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) setQuery("")
  }

  // Roving focus over the visible rows (group headers and expanded items);
  // Left / Right collapse and expand the focused group.
  const rows = (): HTMLElement[] =>
    listRef
      ? Array.from(listRef.querySelectorAll<HTMLElement>("[data-picker-row]"))
      : []
  const focusRow = (index: number) => {
    const all = rows()
    if (all.length === 0) return
    const clamped = Math.max(0, Math.min(all.length - 1, index))
    all[clamped].focus()
  }
  const onListKeyDown = (event: KeyboardEvent) => {
    const all = rows()
    const active = document.activeElement as HTMLElement | null
    const index = active ? all.indexOf(active) : -1
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault()
        focusRow(index + 1)
        break
      case "ArrowUp":
        event.preventDefault()
        if (index <= 0) searchRef?.focus()
        else focusRow(index - 1)
        break
      case "Home":
        event.preventDefault()
        focusRow(0)
        break
      case "End":
        event.preventDefault()
        focusRow(all.length - 1)
        break
      case "ArrowRight":
      case "ArrowLeft": {
        const key = active?.dataset.groupKey
        if (!key) break
        const group = visibleGroups().find((g) => g.key === key)
        if (!group || group.kind === "main") break
        const expand = event.key === "ArrowRight"
        if (isExpanded(group) !== expand && !searching()) {
          event.preventDefault()
          toggleGroup(group)
        }
        break
      }
    }
  }
  const onSearchKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault()
      focusRow(0)
    }
  }

  const rowClass =
    "flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent sm:py-1.5"

  const renderItem = (item: AgentPickerItem, nested: boolean): JSX.Element => (
    <button
      type="button"
      role={props.mode === "multi" ? "checkbox" : "option"}
      aria-checked={props.mode === "multi" ? isSelected(item.id) : undefined}
      aria-selected={props.mode === "single" ? isSelected(item.id) : undefined}
      data-picker-row=""
      data-agent-id={item.id}
      class={cn(
        rowClass,
        nested && "pl-8",
        isSelected(item.id) && "text-foreground",
        !isSelected(item.id) && "text-muted-foreground"
      )}
      onClick={() => pickItem(item)}
    >
      <span
        class={cn(
          "flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border",
          props.mode === "multi" ? "border-input" : "border-transparent",
          props.mode === "multi" && isSelected(item.id)
            ? "bg-primary text-primary-foreground"
            : ""
        )}
        aria-hidden="true"
      >
        <Show when={isSelected(item.id)}>
          <Check class="h-3 w-3" />
        </Show>
      </span>
      <span class="truncate">{itemLabel(item)}</span>
    </button>
  )

  const renderGroup = (group: AgentPickerGroup): JSX.Element => {
    const state = () => groupSelectionState(group, selectedSet())
    const expanded = () => isExpanded(group)
    return (
      <div role="group" aria-label={groupLabel(group)} class="py-0.5">
        <div class="flex items-center gap-1">
          <Show when={props.mode === "multi"}>
            <button
              type="button"
              role="checkbox"
              aria-checked={
                state() === "all"
                  ? "true"
                  : state() === "some"
                    ? "mixed"
                    : "false"
              }
              aria-label={
                group.kind === "app"
                  ? t(msg("All {{app}} chats"), { app: group.label })
                  : t(msg("All {{group}}"), { group: groupLabel(group) })
              }
              data-picker-row=""
              data-group-key={group.key}
              data-group-checkbox=""
              class="ml-2 flex h-6 w-6 shrink-0 items-center justify-center rounded-md outline-none hover:bg-accent focus-visible:bg-accent"
              onClick={() => toggleGroupSelection(group)}
            >
              <span
                class={cn(
                  "flex h-4 w-4 items-center justify-center rounded-sm border border-input",
                  state() !== "none" && "bg-primary text-primary-foreground"
                )}
                aria-hidden="true"
              >
                <Show when={state() === "all"}>
                  <Check class="h-3 w-3" />
                </Show>
                <Show when={state() === "some"}>
                  <Minus class="h-3 w-3" />
                </Show>
              </span>
            </button>
          </Show>
          <button
            type="button"
            aria-expanded={expanded()}
            data-picker-row=""
            data-group-key={group.key}
            data-group-toggle=""
            class={cn(
              rowClass,
              "font-medium",
              props.mode === "multi" && "px-1"
            )}
            onClick={() => toggleGroup(group)}
          >
            <Show
              when={expanded()}
              fallback={
                <ChevronRight
                  class="h-4 w-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              }
            >
              <ChevronDown
                class="h-4 w-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </Show>
            <span class="truncate">{groupLabel(group)}</span>
            <Badge
              variant="secondary"
              class="ml-auto h-5 min-w-6 justify-center px-1.5 text-[11px] tabular-nums"
              data-group-count=""
            >
              {group.items.length}
            </Badge>
          </button>
        </div>
        <Show when={expanded()}>
          <div role={props.mode === "single" ? "listbox" : undefined}>
            <For each={group.items}>{(item) => renderItem(item, true)}</For>
          </div>
        </Show>
      </div>
    )
  }

  return (
    <Popover open={open()} onOpenChange={onOpenChange} placement="bottom-start">
      <PopoverTrigger
        id={props.id}
        disabled={props.disabled}
        aria-label={props["aria-label"]}
        data-agent-picker-trigger=""
        class={cn(
          "flex h-10 w-full items-center justify-between gap-2 rounded-md border border-input bg-background px-3 text-sm",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60",
          props.class
        )}
      >
        <span
          class={cn(
            "truncate",
            summary().kind === "none" && "text-muted-foreground"
          )}
          data-agent-picker-summary=""
        >
          {triggerText()}
        </span>
        <ChevronDown
          class="h-4 w-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
      </PopoverTrigger>
      <PopoverPortal mount={modalPortalMount()}>
        <PopoverContent
          class="z-[60] flex w-[min(22rem,calc(100vw-1.5rem))] flex-col p-0"
          data-agent-picker-popover=""
        >
          <div class="relative border-b p-2">
            <Search
              class="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              ref={(element: HTMLInputElement) => {
                searchRef = element
              }}
              type="search"
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={onSearchKeyDown}
              placeholder={t(msg("Search agents"))}
              aria-label={t(msg("Search agents"))}
              class="h-9 pl-8"
              data-agent-picker-search=""
            />
          </div>
          <div
            ref={(element: HTMLDivElement) => {
              listRef = element
            }}
            class="max-h-[min(60vh,22rem)] overflow-y-auto p-1"
            onKeyDown={onListKeyDown}
          >
            <Show
              when={visibleGroups().length > 0}
              fallback={
                <p class="px-2 py-4 text-center text-sm text-muted-foreground">
                  <Show when={searching()} fallback={<T>No agents yet</T>}>
                    <T>No agents match</T>
                  </Show>
                </p>
              }
            >
              <For each={visibleGroups()}>
                {(group) => (
                  <Show
                    when={group.kind !== "main"}
                    fallback={
                      <div
                        role={props.mode === "single" ? "listbox" : undefined}
                      >
                        <For each={group.items}>
                          {(item) => renderItem(item, false)}
                        </For>
                      </div>
                    }
                  >
                    {renderGroup(group)}
                  </Show>
                )}
              </For>
            </Show>
          </div>
          <Show when={props.mode === "multi"}>
            <div class="flex items-center justify-between gap-2 border-t px-3 py-2">
              <span
                class="text-xs text-muted-foreground"
                data-agent-picker-footer=""
              >
                {triggerText()}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                class="h-7 px-2 text-xs"
                onClick={() => onOpenChange(false)}
              >
                <T>Done</T>
              </Button>
            </div>
          </Show>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}

export default AgentPicker
