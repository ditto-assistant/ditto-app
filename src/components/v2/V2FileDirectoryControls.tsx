import type { JSX } from "solid-js"
import { createUniqueId, For, Index, Show } from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import {
  V2_FILE_SORT_OPTIONS,
  V2_FILE_SOURCE_FILTERS,
  type V2FileSort,
} from "@/components/v2/v2FilesState"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { msg, type TranslateFn, useT } from "@/i18n"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"

export type {
  V2FileCategory,
  V2FileSort,
  V2FileSourceFilter,
} from "@/components/v2/v2FilesState"

export function v2FileKind(artifact: AgentArtifact): string {
  const raw =
    artifact.originalFilename || artifact.path || artifact.fileType || "FILE"
  const extension = raw.includes(".") ? raw.split(".").pop() : artifact.fileType
  return (extension || artifact.artifactType || "FILE")
    .slice(0, 4)
    .toUpperCase()
}

// Sentence-shaped, so they take `t`: the date's position in the phrase is not
// the same in every language.
export function formatV2FileUpdatedAt(value: string, t: TranslateFn): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return t(msg("Saved file"))
  const elapsed = Date.now() - date.getTime()
  if (elapsed < 60_000) return t(msg("Updated just now"))
  if (elapsed < 3_600_000)
    return t(msg("Updated {{n}} min ago"), {
      n: Math.max(1, Math.floor(elapsed / 60_000)),
    })
  if (elapsed < 86_400_000) return t(msg("Updated today"))
  return t(msg("Updated {{date}}"), {
    date: date.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    }),
  })
}

export function formatV2FileUsedAt(value: number, t: TranslateFn): string {
  const date = new Date(value)
  if (!value || Number.isNaN(date.getTime())) return t(msg("Recently used"))
  const elapsed = Date.now() - date.getTime()
  if (elapsed < 60_000) return t(msg("Used just now"))
  if (elapsed < 3_600_000)
    return t(msg("Used {{n}} min ago"), {
      n: Math.max(1, Math.floor(elapsed / 60_000)),
    })
  if (elapsed < 86_400_000) return t(msg("Used today"))
  return t(msg("Used {{date}}"), {
    date: date.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    }),
  })
}

export function formatV2FileSize(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return "0 KB"
  const units = ["B", "KB", "MB", "GB"] as const
  const unitIndex = Math.min(
    Math.floor(Math.log(sizeBytes) / Math.log(1024)),
    units.length - 1
  )
  const value = sizeBytes / 1024 ** unitIndex
  return `${value >= 10 || unitIndex === 0 ? Math.round(value) : value.toFixed(1)} ${units[unitIndex]}`
}

export function V2FileFilterMenu(props: { class?: string }) {
  const t = useT()
  const directory = useV2FilesDirectory()
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
  const agentRadioName = `${createUniqueId()}-file-agent`
  const sourceLabel = () =>
    V2_FILE_SOURCE_FILTERS.find(
      (source) => source.id === directory.sourceFilter()
    )?.label ?? t(msg("All files"))
  const sortLabel = () =>
    V2_FILE_SORT_OPTIONS.find((option) => option.id === directory.sort())
      ?.label ?? t(msg("Date"))
  const agentChoices = () => {
    const options = directory.agentOptions()
    return [
      {
        id: null,
        label: t(msg("All agents and chat apps")),
        kind: "all" as const,
      },
      ...options.filter((option) => option.kind === "agent"),
      ...options.filter((option) => option.kind === "chat-app"),
    ]
  }
  const agentGroups = () => [
    {
      label: t(msg("Agents")),
      choices: agentChoices().filter(
        (choice) => choice.kind === "all" || choice.kind === "agent"
      ),
    },
    {
      label: t(msg("Chat apps")),
      choices: agentChoices().filter((choice) => choice.kind === "chat-app"),
    },
  ]
  const selectAgent = (agentId: string | null): void => {
    directory.selectAgentFilter(agentId)
  }
  const handleAgentKeyDown = (event: KeyboardEvent, index: number): void => {
    const choices = agentChoices()
    let nextIndex: number | null = null
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      nextIndex = (index + 1) % choices.length
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      nextIndex = (index - 1 + choices.length) % choices.length
    } else if (event.key === "Home") {
      nextIndex = 0
    } else if (event.key === "End") {
      nextIndex = choices.length - 1
    }

    if (nextIndex === null) return
    event.preventDefault()
    selectAgent(choices[nextIndex].id)

    const group = (event.currentTarget as HTMLInputElement).closest(
      '[role="radiogroup"]'
    )
    queueMicrotask(() => {
      group
        ?.querySelectorAll<HTMLInputElement>('input[type="radio"]')
        .item(nextIndex)
        .focus()
    })
  }
  const selectSource = (
    source: (typeof V2_FILE_SOURCE_FILTERS)[number]["id"]
  ): void => {
    directory.selectSourceFilter(
      directory.sourceFilter() === source ? "all" : source
    )
  }
  const selectSort = (sort: V2FileSort): void => {
    directory.selectSort(sort)
  }

  return (
    <Popover
      fitViewport
      gutter={8}
      placement={isDesktop() ? "right-start" : "bottom-end"}
    >
      <PopoverTrigger
        class={`v2-file-filter-trigger ${props.class ?? ""}`}
        aria-label={`Filter and sort files. Agent: ${directory.agentFilterLabel()}. Source: ${sourceLabel()}. Sort: ${sortLabel()}`}
        aria-pressed={
          directory.agentFilter() !== null ||
          directory.sourceFilter() !== "all" ||
          directory.sort() !== "date"
        }
      >
        <V2Icon name="file-filter" />
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent class="v2-file-filter-popover v2-floating-menu v2-portal-scope">
          <section
            class="v2-file-filter-section is-agent"
            aria-label={t(msg("Agent"))}
          >
            <header>
              <strong>{t(msg("Agent"))}</strong>
              <Show when={directory.agentFilter() !== null}>
                <button
                  type="button"
                  onClick={() => directory.selectAgentFilter(null)}
                >
                  Clear
                </button>
              </Show>
            </header>
            <div
              class="v2-file-filter-agent-list"
              role="radiogroup"
              aria-label={t(msg("Filter files by agent"))}
            >
              <For each={agentGroups()}>
                {(group) => (
                  <Show when={group.choices.length > 0}>
                    <div class="v2-file-filter-agent-group-label">
                      {group.label}
                    </div>
                    <Index each={group.choices}>
                      {(agent) => {
                        const index = () =>
                          agentChoices().findIndex(
                            (choice) => choice.id === agent().id
                          )
                        return (
                          <label
                            class="v2-file-filter-agent-option"
                            classList={{
                              "is-selected":
                                directory.agentFilter() === agent().id,
                            }}
                          >
                            <input
                              type="radio"
                              name={agentRadioName}
                              checked={directory.agentFilter() === agent().id}
                              onChange={() => selectAgent(agent().id)}
                              onKeyDown={(event) =>
                                handleAgentKeyDown(event, index())
                              }
                            />
                            <span>{agent().label}</span>
                            <V2Icon name="check" />
                          </label>
                        )
                      }}
                    </Index>
                  </Show>
                )}
              </For>
            </div>
          </section>

          <section
            class="v2-file-filter-section is-source"
            aria-label={t(msg("Source"))}
          >
            <header>
              <strong>{t(msg("Source"))}</strong>
              <Show when={directory.sourceFilter() !== "all"}>
                <button
                  type="button"
                  onClick={() => directory.selectSourceFilter("all")}
                >
                  Clear
                </button>
              </Show>
            </header>
            <div class="v2-file-filter-source-list">
              <For each={V2_FILE_SOURCE_FILTERS}>
                {(source) => (
                  <button
                    type="button"
                    classList={{
                      "is-selected": directory.sourceFilter() === source.id,
                    }}
                    aria-pressed={directory.sourceFilter() === source.id}
                    onClick={() => selectSource(source.id)}
                  >
                    <span>{source.label}</span>
                    <V2Icon name="check" />
                  </button>
                )}
              </For>
            </div>
          </section>

          <section
            class="v2-file-filter-section is-sort"
            aria-label={t(msg("Sort by"))}
          >
            <header>
              <strong>{t(msg("Sort by"))}</strong>
            </header>
            <div
              class="v2-file-filter-sort-list"
              role="radiogroup"
              aria-label={t(msg("Sort files"))}
            >
              <For each={V2_FILE_SORT_OPTIONS}>
                {(option) => (
                  <button
                    type="button"
                    role="radio"
                    classList={{
                      "is-selected": directory.sort() === option.id,
                    }}
                    aria-checked={directory.sort() === option.id}
                    onClick={() => selectSort(option.id)}
                  >
                    <span>{option.label}</span>
                    <V2Icon name="check" />
                  </button>
                )}
              </For>
            </div>
          </section>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}

export function V2FileDirectoryRow(props: {
  class?: string
  disabled?: boolean
  detail: string
  icon?: V2IconName
  kind: string
  label?: string
  onClick: () => void
  previewURL?: string
  title: string
  /**
   * Rendered as a SIBLING of the row button, never inside it — a menu trigger
   * nested in a button is invalid markup and unreachable by keyboard.
   */
  actions?: JSX.Element
  /** Indent depth for rows nested under a folder. */
  depth?: number
  /** Set on folder rows so assistive tech announces open/closed state. */
  expanded?: boolean
}) {
  const hasTypeIcon = () =>
    props.icon?.startsWith("file-") && props.icon !== "file-filter"
  const row = (
    <button
      type="button"
      class={`v2-file-row ${props.class ?? ""}`}
      classList={{
        "is-nested": (props.depth ?? 0) > 0,
        "is-expanded": props.expanded === true,
      }}
      style={
        props.depth ? { "--v2-file-row-depth": String(props.depth) } : undefined
      }
      disabled={props.disabled}
      aria-expanded={props.expanded}
      aria-label={props.label ?? `Open ${props.title}`}
      onClick={props.onClick}
    >
      <span
        class="v2-file-kind"
        classList={{
          "has-preview": Boolean(props.previewURL),
          "has-type-icon": hasTypeIcon(),
        }}
        aria-hidden="true"
      >
        <Show
          when={props.previewURL}
          fallback={
            <>
              <V2Icon name={props.icon ?? "doc"} />
              <Show when={!hasTypeIcon()}>
                <small>{props.kind}</small>
              </Show>
            </>
          }
        >
          {(previewURL) => <img src={previewURL()} alt="" />}
        </Show>
      </span>
      <span class="v2-person-copy">
        <strong>{props.title}</strong>
        <small>{props.detail}</small>
      </span>
      <V2Icon name="forward" />
    </button>
  )

  if (!props.actions) return row
  return (
    <div class="v2-file-row-wrap">
      {row}
      {props.actions}
    </div>
  )
}
