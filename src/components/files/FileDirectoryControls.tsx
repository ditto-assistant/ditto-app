import { createUniqueId, For, Show } from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { useAndroidRenderingStability } from "@/lib/androidRenderingStability"
import { useSafePreviewURL } from "./useSafePreviewURL"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { BrandIcon, type IconName } from "@/components/shell/Brand"
import { useFilesDirectory } from "@/components/files/FilesDirectory"
import {
  FILE_SORT_OPTIONS,
  FILE_SOURCE_FILTERS,
} from "@/components/files/filesState"
import { LIBRARY_TYPE_FILTERS } from "@/components/files/libraryModel"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { msg, type TranslateFn, useT } from "@/i18n"
import {
  ignoreHeldEnter,
  moveFocusFromPressed,
} from "@/lib/restoreFocusIfDropped"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import type { JSX } from "@solidjs/web"
import { isComposingKey } from "@/lib/isComposingKey"
import { isSpreadsheetArtifact } from "@/lib/artifactTypes"

export type {
  FileCategory,
  FileSort,
  FileSourceFilter,
} from "@/components/files/filesState"

export function fileKind(artifact: AgentArtifact): string {
  // A Library spreadsheet is stored as a Markdown record, so its path ends in
  // ".md". Name the file people see, as its icon does.
  if (isSpreadsheetArtifact(artifact)) return "XLSX"
  const raw =
    artifact.originalFilename || artifact.path || artifact.fileType || "FILE"
  const extension = raw.includes(".") ? raw.split(".").pop() : artifact.fileType
  return (extension || artifact.artifactType || "FILE")
    .slice(0, 4)
    .toUpperCase()
}

// Sentence-shaped, so they take `t`: the date's position in the phrase is not
// the same in every language.
export function formatFileUpdatedAt(value: string, t: TranslateFn): string {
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

export function formatFileUsedAt(value: number, t: TranslateFn): string {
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

export function FileFilterMenu(props: {
  class?: string
  /** Where the menu opens; the Library's header menu drops down from the right. */
  placement?: "bottom-end"
}) {
  const t = useT()
  const directory = useFilesDirectory()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const agentRadioName = `${createUniqueId()}-file-agent`
  // Clear disappears on activation. Keep keyboard users in this section
  // before the popover can reset focus to the top of the panel.
  const leaveClear = (
    event: MouseEvent & { currentTarget: HTMLButtonElement }
  ) => {
    const button = event.currentTarget
    if (button !== document.activeElement) return
    moveFocusFromPressed(event, {
      control: button
        .closest("section")
        ?.querySelector<HTMLElement>(
          'button[aria-pressed], input[type="radio"]'
        ),
    })
  }
  const sourceLabel = () =>
    FILE_SOURCE_FILTERS.find((source) => source.id === directory.sourceFilter())
      ?.label ?? t(msg("All files"))
  // Google Drive is a source only where the backend has the Library.
  const sourceChoices = () =>
    FILE_SOURCE_FILTERS.filter(
      (source) =>
        source.id !== "all" &&
        (source.id !== "google-drive" || directory.driveAvailable())
    )
  const typeLabel = () =>
    directory.typeFilter().size === 0
      ? "Any type"
      : LIBRARY_TYPE_FILTERS.filter((type) =>
          directory.typeFilter().has(type.id)
        )
          .map((type) => type.label)
          .join(", ")
  const sortLabel = () =>
    FILE_SORT_OPTIONS.find((option) => option.id === directory.sort())?.label ??
    t(msg("Date"))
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
  // The section header already says "Agent"; group labels only help when
  // chat apps are listed alongside agents.
  const showAgentGroupLabels = () =>
    agentChoices().some((choice) => choice.kind === "chat-app")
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
    source: (typeof FILE_SOURCE_FILTERS)[number]["id"]
  ): void => {
    directory.selectSourceFilter(
      directory.sourceFilter() === source ? "all" : source
    )
  }
  const handleSortKeyDown = (
    event: KeyboardEvent & { currentTarget: HTMLButtonElement },
    index: number
  ): void => {
    if (
      isComposingKey(event) ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return
    const count = FILE_SORT_OPTIONS.length
    let next: number
    if (event.key === "ArrowDown" || event.key === "ArrowRight")
      next = (index + 1) % count
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft")
      next = (index + count - 1) % count
    else if (event.key === "Home") next = 0
    else if (event.key === "End") next = count - 1
    else return

    event.preventDefault()
    directory.selectSort(FILE_SORT_OPTIONS[next].id)
    event.currentTarget.parentElement
      ?.querySelectorAll<HTMLButtonElement>('[role="radio"]')
      [next]?.focus()
  }

  return (
    <Popover
      // Modal so keyboard users land inside the portaled panel: Kobalte moves
      // focus to the first control, keeps Tab within the panel and returns
      // focus to the trigger on close. Page scroll stays unlocked.
      modal
      preventScroll={false}
      fitViewport
      gutter={8}
      placement={
        props.placement ?? (isDesktop() ? "right-start" : "bottom-end")
      }
    >
      <PopoverTrigger
        class={`file-filter-trigger ${props.class ?? ""}`}
        aria-label={`Filter and sort files. Type: ${typeLabel()}. Agent: ${directory.agentFilterLabel()}. Source: ${sourceLabel()}. Sort: ${sortLabel()}`}
        title={t(msg("Filters"))}
        aria-pressed={
          directory.agentFilter() !== null ||
          directory.sourceFilter() !== "all" ||
          directory.typeFilter().size > 0 ||
          directory.sort() !== "date"
            ? "true"
            : "false"
        }
      >
        <BrandIcon name="file-filter" />
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent
          class="file-filter-popover floating-menu portal-scope"
          onKeyDown={ignoreHeldEnter}
          aria-label={t(msg("Filter and sort files"))}
        >
          <section
            class="file-filter-section is-type"
            aria-label={t(msg("File type"))}
          >
            <header>
              <strong>{t(msg("File type"))}</strong>
              <Show when={directory.typeFilter().size > 0}>
                <button
                  type="button"
                  onClick={(event) => {
                    leaveClear(event)
                    for (const type of [...directory.typeFilter()])
                      directory.toggleTypeFilter(type)
                  }}
                >
                  {t(msg("Clear"))}{" "}
                  <span class="sr-only">{t(msg("File type"))}</span>
                </button>
              </Show>
            </header>
            <div class="file-filter-source-list">
              <For each={LIBRARY_TYPE_FILTERS}>
                {(type) => (
                  <button
                    type="button"
                    class={{
                      "is-selected": directory.typeFilter().has(type.id),
                    }}
                    aria-pressed={
                      directory.typeFilter().has(type.id) ? "true" : "false"
                    }
                    onClick={() => directory.toggleTypeFilter(type.id)}
                  >
                    <span>{t(type.label)}</span>
                    <BrandIcon name="check" />
                  </button>
                )}
              </For>
            </div>
          </section>

          <section
            class="file-filter-section is-source"
            aria-label={t(msg("Source"))}
          >
            <header>
              <strong>{t(msg("Source"))}</strong>
              <Show when={directory.sourceFilter() !== "all"}>
                <button
                  type="button"
                  onClick={(event) => {
                    leaveClear(event)
                    directory.selectSourceFilter("all")
                  }}
                >
                  {t(msg("Clear"))}{" "}
                  <span class="sr-only">{t(msg("Source"))}</span>
                </button>
              </Show>
            </header>
            <div class="file-filter-source-list">
              <For each={sourceChoices()}>
                {(source) => (
                  <button
                    type="button"
                    class={{
                      "is-selected": directory.sourceFilter() === source.id,
                    }}
                    aria-pressed={
                      directory.sourceFilter() === source.id ? "true" : "false"
                    }
                    onClick={() => selectSource(source.id)}
                  >
                    <span>{source.label}</span>
                    <BrandIcon name="check" />
                  </button>
                )}
              </For>
            </div>
          </section>

          <section
            class="file-filter-section is-sort"
            aria-label={t(msg("Sort by"))}
          >
            <header>
              <strong>{t(msg("Sort by"))}</strong>
            </header>
            <div
              class="file-filter-sort-list"
              role="radiogroup"
              aria-label={t(msg("Sort files"))}
            >
              <For each={FILE_SORT_OPTIONS}>
                {(option, index) => (
                  <button
                    type="button"
                    role="radio"
                    class={{
                      "is-selected": directory.sort() === option.id,
                    }}
                    aria-checked={
                      directory.sort() === option.id ? "true" : "false"
                    }
                    tabindex={directory.sort() === option.id ? 0 : -1}
                    onKeyDown={(event) => handleSortKeyDown(event, index())}
                    onClick={() => directory.selectSort(option.id)}
                  >
                    <span>{option.label}</span>
                    <BrandIcon name="check" />
                  </button>
                )}
              </For>
            </div>
          </section>

          {/* Last, because the roster can be any length and the menu scrolls. */}
          <section
            class="file-filter-section is-agent"
            aria-label={t(msg("Agent"))}
          >
            <header>
              <strong>{t(msg("Agent"))}</strong>
              <Show when={directory.agentFilter() !== null}>
                <button
                  type="button"
                  onClick={(event) => {
                    leaveClear(event)
                    directory.selectAgentFilter(null)
                  }}
                >
                  {t(msg("Clear"))}{" "}
                  <span class="sr-only">{t(msg("Agent"))}</span>
                </button>
              </Show>
            </header>
            <div
              class="file-filter-agent-list"
              role="radiogroup"
              aria-label={t(msg("Filter files by agent"))}
            >
              {/* Keep group controls mounted when filtering rebuilds the roster. */}
              <For keyed={false} each={agentGroups()}>
                {(group) => (
                  <Show when={group().choices.length > 0}>
                    <Show when={showAgentGroupLabels()}>
                      <div class="file-filter-agent-group-label">
                        {group().label}
                      </div>
                    </Show>
                    <For keyed={false} each={group().choices}>
                      {(agent) => {
                        const index = () =>
                          agentChoices().findIndex(
                            (choice) => choice.id === agent().id
                          )
                        return (
                          <label
                            class={[
                              "file-filter-agent-option",
                              {
                                "is-selected":
                                  directory.agentFilter() === agent().id,
                              },
                            ]}
                          >
                            <input
                              type="radio"
                              name={agentRadioName}
                              checked={directory.agentFilter() === agent().id}
                              tabindex={
                                directory.agentFilter() === agent().id ? 0 : -1
                              }
                              onChange={() => selectAgent(agent().id)}
                              onKeyDown={(event) =>
                                handleAgentKeyDown(event, index())
                              }
                            />
                            <span>{agent().label}</span>
                            <BrandIcon name="check" />
                          </label>
                        )
                      }}
                    </For>
                  </Show>
                )}
              </For>
            </div>
          </section>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}

export function FileStarIcon(props: { filled?: boolean }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill={props.filled ? "currentColor" : "none"}
      stroke="currentColor"
      stroke-width="1.6"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="m12 3 2.78 5.63L21 9.54l-4.5 4.39 1.06 6.2L12 17.2l-5.56 2.93 1.06-6.2L3 9.54l6.22-.91L12 3Z" />
    </svg>
  )
}

export function FileLibraryToolbar(props: {
  /** Takes focus when "Clear filters" is pressed, which removes that button. */
  searchField?: () => HTMLInputElement | undefined
}) {
  const directory = useFilesDirectory()
  const sortLabel = () =>
    FILE_SORT_OPTIONS.find((item) => item.id === directory.sort())?.label ??
    "Date"
  return (
    <div class="file-library-toolbar">
      <div class="file-library-filters">
        {/* Inside one of your folders, the folder is already chosen. */}
        <Show when={directory.ownFolder() === null}>
          <Popover gutter={6} placement="bottom-start">
            <PopoverTrigger
              class="file-toolbar-button file-toolbar-folder"
              aria-label="Filter by folder"
              aria-pressed={
                directory.folderFilter() !== null ? "true" : "false"
              }
              title={
                directory.folderFilter() === null
                  ? "All folders"
                  : directory.folderFilter() || "Top level"
              }
            >
              <BrandIcon name="folder" />
              <span>
                {directory.folderFilter() === null
                  ? "All folders"
                  : directory.folderFilter() || "Top level"}
              </span>
              <BrandIcon name="down" />
            </PopoverTrigger>
            <PopoverPortal>
              <PopoverContent class="file-toolbar-menu floating-menu portal-scope">
                <strong>Folder</strong>
                <button
                  type="button"
                  aria-pressed={
                    directory.folderFilter() === null ? "true" : "false"
                  }
                  onClick={() => directory.selectFolderFilter(null)}
                >
                  All folders
                  <Show when={directory.folderFilter() === null}>
                    <BrandIcon name="check" />
                  </Show>
                </button>
                <For each={directory.folderOptions()}>
                  {(folder) => (
                    <button
                      type="button"
                      aria-pressed={
                        directory.folderFilter() === folder ? "true" : "false"
                      }
                      onClick={() => directory.selectFolderFilter(folder)}
                    >
                      <span>{folder || "Top level"}</span>
                      <Show when={directory.folderFilter() === folder}>
                        <BrandIcon name="check" />
                      </Show>
                    </button>
                  )}
                </For>
              </PopoverContent>
            </PopoverPortal>
          </Popover>
        </Show>
        <button
          type="button"
          class="file-toolbar-button file-toolbar-starred"
          aria-label="Starred"
          aria-pressed={directory.starredOnly() ? "true" : "false"}
          title="Starred files on this device"
          onClick={() => directory.setStarredOnly(!directory.starredOnly())}
        >
          <FileStarIcon filled={directory.starredOnly()} />
          <span>Starred</span>
        </button>
        <Popover gutter={6} placement="bottom-start">
          <PopoverTrigger
            class="file-toolbar-button file-toolbar-sort"
            aria-label={`Sort files: ${sortLabel()}`}
          >
            <span>Sort: {sortLabel()}</span>
            <BrandIcon name="down" />
          </PopoverTrigger>
          <PopoverPortal>
            <PopoverContent class="file-toolbar-menu floating-menu portal-scope">
              <strong>Sort by</strong>
              <For each={FILE_SORT_OPTIONS}>
                {(option) => (
                  <button
                    type="button"
                    aria-pressed={
                      directory.sort() === option.id ? "true" : "false"
                    }
                    onClick={() => directory.selectSort(option.id)}
                  >
                    <span>{option.label}</span>
                    <Show when={directory.sort() === option.id}>
                      <BrandIcon name="check" />
                    </Show>
                  </button>
                )}
              </For>
            </PopoverContent>
          </PopoverPortal>
        </Popover>
        <Show
          when={
            directory.query().trim() ||
            directory.agentFilter() !== null ||
            directory.sourceFilter() !== "all" ||
            (directory.folderFilter() !== null &&
              directory.ownFolder() === null)
          }
        >
          <button
            type="button"
            class="file-toolbar-clear"
            onClick={(event) => {
              moveFocusFromPressed(event, { field: props.searchField?.() })
              directory.clearFilters()
            }}
          >
            Clear filters
          </button>
        </Show>
      </div>

      <Show when={directory.starredOnly()}>
        <p class="file-local-note">Stars are saved on this device.</p>
      </Show>
    </div>
  )
}

export function FileDirectoryRow(props: {
  class?: string
  disabled?: boolean
  detail: string
  icon?: IconName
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
  layoutKey?: string
  location?: string
  addedAt?: string
  onLocation?: () => void
  starred?: boolean
  onToggleStarred?: () => void
  selected?: boolean
}) {
  const androidRenderingStability = useAndroidRenderingStability()
  const { previewURL: activePreviewURL, markFailed: markPreviewFailed } =
    useSafePreviewURL(() => props.previewURL || "", androidRenderingStability)
  const hasTypeIcon = () =>
    props.icon?.startsWith("file-") && props.icon !== "file-filter"
  const row = (
    <button
      type="button"
      class={[
        `file-row ${props.class ?? ""}`,
        {
          "is-nested": (props.depth ?? 0) > 0,
          "is-expanded": props.expanded === true,
        },
      ]}
      style={
        props.depth
          ? { "--app-file-row-depth": String(props.depth) }
          : undefined
      }
      disabled={props.disabled}
      aria-current={props.selected ? "true" : undefined}
      aria-expanded={
        props.expanded === undefined
          ? undefined
          : props.expanded
            ? "true"
            : "false"
      }
      aria-label={props.label ?? `Open ${props.title}`}
      onClick={props.onClick}
    >
      <span
        class={[
          "file-kind",
          {
            "has-preview": Boolean(activePreviewURL()),
            "has-type-icon": hasTypeIcon(),
          },
        ]}
        aria-hidden="true"
      >
        <Show
          when={activePreviewURL()}
          keyed
          fallback={
            <>
              <BrandIcon name={props.icon ?? "doc"} />
              <Show when={!hasTypeIcon()}>
                <small>{props.kind}</small>
              </Show>
            </>
          }
        >
          {(previewURL) => (
            <img
              src={previewURL}
              alt=""
              onError={() => markPreviewFailed(previewURL)}
            />
          )}
        </Show>
      </span>
      <span class="person-copy">
        <strong>{props.title}</strong>
        <small>{props.detail}</small>
      </span>
      <BrandIcon name="forward" />
    </button>
  )

  if (!props.actions) return row
  return (
    <div
      class={[
        "file-row-wrap",
        {
          "is-selected": props.selected === true,
          "has-metadata": props.location !== undefined,
        },
      ]}
      data-layout-key={props.layoutKey}
      data-file-kind={props.icon}
    >
      {row}
      <Show when={props.location !== undefined}>
        <button
          type="button"
          class="file-location"
          onClick={props.onLocation}
          title={props.location || "Top level"}
          aria-label={`Show folder ${props.location || "Top level"}`}
        >
          <BrandIcon name="folder" />
          <span>{props.location || "Top level"}</span>
        </button>
        <time
          class="file-added"
          datetime={props.addedAt}
          title={
            props.addedAt && Number.isFinite(Date.parse(props.addedAt))
              ? new Date(props.addedAt).toLocaleString()
              : undefined
          }
        >
          {props.addedAt && Number.isFinite(Date.parse(props.addedAt))
            ? new Date(props.addedAt).toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
                ...(new Date(props.addedAt).getFullYear() !==
                new Date().getFullYear()
                  ? { year: "numeric" }
                  : {}),
              })
            : "—"}
        </time>
      </Show>
      <Show when={props.onToggleStarred}>
        <button
          type="button"
          class="file-star"
          aria-label={`${props.starred ? "Unstar" : "Star"} ${props.title}`}
          aria-pressed={
            props.starred === undefined
              ? undefined
              : props.starred
                ? "true"
                : "false"
          }
          title={
            props.starred ? "Remove star on this device" : "Star on this device"
          }
          onClick={props.onToggleStarred}
        >
          <FileStarIcon filled={props.starred} />
        </button>
      </Show>
      {props.actions}
    </div>
  )
}

export function FileLayoutToggle() {
  const directory = useFilesDirectory()
  return (
    <div class="file-layout-toggle" role="group" aria-label="File layout">
      <button
        type="button"
        aria-label="List view"
        aria-pressed={directory.layout() === "list" ? "true" : "false"}
        onClick={() => directory.selectLayout("list")}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1" />
        </svg>
      </button>
      <button
        type="button"
        aria-label="Grid view"
        aria-pressed={directory.layout() === "grid" ? "true" : "false"}
        onClick={() => directory.selectLayout("grid")}
      >
        <BrandIcon name="grid" />
      </button>
    </div>
  )
}
