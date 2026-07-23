import { For, Show } from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { V2Icon } from "@/components/v2/V2Brand"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import {
  isV2FileCategory,
  V2_FILE_CATEGORIES,
  V2_FILE_SOURCE_FILTERS,
  type V2FilesDestination,
  type V2FileSourceFilter,
  type V2StorageGroup,
} from "@/components/v2/v2FilesState"
import { useAtlasStatus } from "@/hooks/useAtlasStatus"
import {
  mainSurface,
  memoriesTab,
  setSubjectsFilter,
  subjectsFilter,
  type SubjectsFilter,
} from "@/hooks/useHomeScreen"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"

export type {
  V2FileCategory,
  V2FileSourceFilter,
  V2FilesDestination,
  V2StorageGroup,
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
  onSelect?: (destination: V2FilesDestination) => void
}) {
  const directory = useV2FilesDirectory()
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const surfaces = useSurfaceCoordinator()
  const activeDestination = (): V2FilesDestination => {
    if (mainSurface() === "memories") {
      return memoriesTab() === "map" ? "graph" : "memories"
    }
    return directory.category()
  }
  const activeGroup = (): V2StorageGroup =>
    mainSurface() === "memories" ? "memories" : "files"
  const selectDestination = (destination: V2FilesDestination): void => {
    if (props.onSelect) {
      props.onSelect(destination)
      return
    }
    if (isV2FileCategory(destination)) {
      directory.selectCategory(destination)
      surfaces.openFiles({ workspaceId: null })
      return
    }
    surfaces.openMemories(destination === "graph" ? "map" : "subjects")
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
    <Show
      when={activeGroup() === "memories"}
      fallback={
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
                        aria-checked={activeDestination() === destination.id}
                        classList={{
                          "is-selected": activeDestination() === destination.id,
                        }}
                        onClick={() => selectDestination(destination.id)}
                      >
                        {destination.label}
                      </button>
                    )}
                  </For>
                </div>
              </section>

              <section
                class="v2-file-filter-section is-source"
                aria-label="Source"
              >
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
      }
    >
      <V2MemoryFilter class={props.class} />
    </Show>
  )
}

function V2MemoryFilter(props: { class?: string }) {
  const atlas = useAtlasStatus()
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const isIngesting = () => subjectsFilter() === "ingesting"
  const summary = () =>
    isIngesting()
      ? atlas.pendingCount() > 0
        ? `Ingesting (${atlas.pendingCount()})`
        : "Ingesting"
      : "All"

  const selectStatus = (status: SubjectsFilter): void => {
    setSubjectsFilter(status)
  }

  return (
    <Popover
      gutter={8}
      placement={isDesktop() ? "right-start" : "bottom-start"}
    >
      <PopoverTrigger
        class={`v2-file-filter-trigger ${props.class ?? ""}`}
        aria-label={`Filter memories: ${summary()}`}
        aria-pressed={isIngesting()}
      >
        <V2Icon name="sliders" />
        <span>Filter</span>
        <small>{summary()}</small>
      </PopoverTrigger>
      <PopoverPortal>
        <PopoverContent class="v2-file-filter-popover v2-memory-filter-popover v2-portal-scope">
          <section class="v2-file-filter-section" aria-label="Memory status">
            <header>
              <strong>Status</strong>
              <small>Choose one</small>
            </header>
            <div
              class="v2-file-filter-type-grid"
              role="radiogroup"
              aria-label="Memory status"
            >
              <button
                type="button"
                role="radio"
                aria-checked={!isIngesting()}
                classList={{ "is-selected": !isIngesting() }}
                onClick={() => selectStatus("all")}
              >
                All
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={isIngesting()}
                classList={{ "is-selected": isIngesting() }}
                onClick={() => selectStatus("ingesting")}
              >
                Ingesting
                <Show when={atlas.pendingCount() > 0}>
                  <small>{atlas.pendingCount()}</small>
                </Show>
              </button>
            </div>
          </section>
        </PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}

export function V2StorageGroupSelector(props: {
  class?: string
  onNavigate?: () => void
}) {
  const surfaces = useSurfaceCoordinator()
  const activeGroup = (): V2StorageGroup =>
    mainSurface() === "memories" ? "memories" : "files"

  const selectGroup = (group: V2StorageGroup): void => {
    if (group === "files") {
      surfaces.openFiles({ workspaceId: null })
    } else {
      surfaces.openMemories(memoriesTab() === "map" ? "map" : "subjects")
    }
    props.onNavigate?.()
  }

  return (
    <nav
      class={`v2-workspace-pill v2-storage-group-pill ${props.class ?? ""}`}
      aria-label="Files or Memories"
    >
      <button
        type="button"
        classList={{ "is-selected": activeGroup() === "files" }}
        aria-pressed={activeGroup() === "files"}
        onClick={() => selectGroup("files")}
      >
        Files
      </button>
      <button
        type="button"
        classList={{ "is-selected": activeGroup() === "memories" }}
        aria-pressed={activeGroup() === "memories"}
        onClick={() => selectGroup("memories")}
      >
        Memories
      </button>
    </nav>
  )
}

export function V2FileDirectoryRow(props: {
  class?: string
  disabled?: boolean
  detail: string
  kind: string
  label?: string
  onClick: () => void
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
      <span class="v2-file-kind">{props.kind}</span>
      <span class="v2-person-copy">
        <strong>{props.title}</strong>
        <small>{props.detail}</small>
      </span>
      <V2Icon name="forward" />
    </button>
  )
}
