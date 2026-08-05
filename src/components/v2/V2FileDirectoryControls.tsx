import { For, Show } from "solid-js"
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
  V2_FILE_CATEGORIES,
  V2_FILE_SOURCE_FILTERS,
  type V2FileCategory,
  type V2FileSourceFilter,
} from "@/components/v2/v2FilesState"
import { useMediaQuery } from "@/hooks/useMediaQuery"

export type {
  V2FileCategory,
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

export function formatV2FileUpdatedAt(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "Saved file"
  const elapsed = Date.now() - date.getTime()
  if (elapsed < 60_000) return "Updated just now"
  if (elapsed < 3_600_000)
    return `Updated ${Math.max(1, Math.floor(elapsed / 60_000))} min ago`
  if (elapsed < 86_400_000) return "Updated today"
  return `Updated ${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
}

export function V2FileCategoryTabs(props: {
  class?: string
  onSelect?: (destination: V2FileCategory) => void
}) {
  const directory = useV2FilesDirectory()
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const selectDestination = (destination: V2FileCategory): void => {
    if (props.onSelect) {
      props.onSelect(destination)
      return
    }
    directory.selectCategory(destination)
  }

  const sourceLabel = () =>
    V2_FILE_SOURCE_FILTERS.find(
      (source) => source.id === directory.sourceFilter()
    )?.label
  const filterSummary = () =>
    sourceLabel()
      ? `${directory.categoryLabel()} · ${sourceLabel()}`
      : directory.categoryLabel()
  const selectSource = (source: Exclude<V2FileSourceFilter, "all">): void => {
    directory.selectSourceFilter(
      directory.sourceFilter() === source ? "all" : source
    )
  }

  return (
    <Popover
      gutter={8}
      placement={isDesktop() ? "right-start" : "bottom-start"}
    >
      <PopoverTrigger
        class={`v2-file-filter-trigger ${props.class ?? ""}`}
        aria-label={`Filter files: ${filterSummary()}`}
        aria-pressed={directory.sourceFilter() !== "all"}
      >
        <V2Icon name="sliders" />
        <span>Filter</span>
        <small>{filterSummary()}</small>
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent class="v2-file-filter-popover v2-portal-scope">
          <section class="v2-file-filter-section" aria-label="Type">
            <header>
              <strong>Type</strong>
              <small>Choose one</small>
            </header>
            <div
              class="v2-file-filter-type-grid"
              role="radiogroup"
              aria-label="File type"
            >
              <For each={V2_FILE_CATEGORIES}>
                {(destination) => (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={directory.category() === destination.id}
                    classList={{
                      "is-selected": directory.category() === destination.id,
                    }}
                    onClick={() => selectDestination(destination.id)}
                  >
                    {destination.label}
                  </button>
                )}
              </For>
            </div>
          </section>

          <section class="v2-file-filter-section is-source" aria-label="Source">
            <header>
              <strong>Source</strong>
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
}) {
  return (
    <button
      type="button"
      class={`v2-file-row ${props.class ?? ""}`}
      disabled={props.disabled}
      aria-label={props.label ?? `Open ${props.title}`}
      onClick={props.onClick}
    >
      <span
        class="v2-file-kind"
        classList={{ "has-preview": Boolean(props.previewURL) }}
        aria-hidden="true"
      >
        <Show
          when={props.previewURL}
          fallback={
            <>
              <V2Icon name={props.icon ?? "doc"} />
              <small>{props.kind}</small>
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
}
