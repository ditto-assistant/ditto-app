import { For, Match, onCleanup, onMount, Show, Switch } from "solid-js"
import { createV2ListMotion } from "./v2ListMotion"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import {
  formatV2FileSize,
  formatV2FileUpdatedAt,
  formatV2FileUsedAt,
  V2FileDirectoryRow,
  v2FileKind,
} from "@/components/v2/V2FileDirectoryControls"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import { v2FileFolder, v2FileIdentity } from "@/lib/v2FilePreferences"
import type { V2FileCategory } from "@/components/v2/v2FilesState"
import V2FileRowMenu from "@/components/v2/V2FileRowMenu"
import { msg, useT } from "@/i18n"
import { isImageArtifact } from "@/lib/artifactTypes"
import { v2ArtifactIcon } from "@/components/v2/v2FileIcons"

export { v2ArtifactIcon }

/**
 * Artifact paths carry their folder in the path itself ("notes/q3/plan.md"),
 * so the directory is reconstructed as a real tree: only top-level folders sit
 * at the root, and descendants appear when their parent is expanded. Grouping
 * by the whole parent path instead listed every nested directory as its own
 * root row ("ditto-app" next to "ditto-app/cmd/worker"), which is not how a
 * file browser reads.
 */
export type V2FileTreeNode = {
  /** Full path of this folder ("ditto-app/cmd"); unique, so it keys expansion. */
  path: string
  /** Segment(s) this row owns — collapsed chains show as "a/b". */
  name: string
  folders: V2FileTreeNode[]
  files: AgentArtifact[]
  /** Files at or below this node. */
  fileCount: number
  /** Distinct agents owning files at or below this node, in first-seen order. */
  agentIds: string[]
}

type FolderDraft = {
  path: string
  name: string
  children: Map<string, FolderDraft>
  files: AgentArtifact[]
}

function draftFolder(path: string, name: string): FolderDraft {
  return { path, name, children: new Map(), files: [] }
}

function finalizeFolder(draft: FolderDraft): V2FileTreeNode {
  const folders = [...draft.children.values()]
    .sort((left, right) => left.name.localeCompare(right.name))
    .map(finalizeFolder)

  // A folder whose only content is one subfolder is pure indirection — agent
  // paths produce these chains by the hundred (.agents/skills/impeccable) — so
  // it merges into its child the way a file browser collapses empty parents.
  if (draft.files.length === 0 && folders.length === 1) {
    const only = folders[0]
    return { ...only, name: `${draft.name}/${only.name}` }
  }

  const agentIds = new Set<string>()
  for (const file of draft.files) agentIds.add(file.agentId)
  for (const folder of folders) {
    for (const agentId of folder.agentIds) agentIds.add(agentId)
  }

  return {
    path: draft.path,
    name: draft.name,
    folders,
    files: draft.files,
    fileCount:
      draft.files.length +
      folders.reduce((total, folder) => total + folder.fileCount, 0),
    agentIds: [...agentIds],
  }
}

export function v2GroupArtifactsByFolder(artifacts: AgentArtifact[]): {
  folders: V2FileTreeNode[]
  loose: AgentArtifact[]
} {
  const roots = new Map<string, FolderDraft>()
  const loose: AgentArtifact[] = []

  for (const artifact of artifacts) {
    // The file name is the last segment; everything before it is the folder
    // chain. Empty segments ("a//b", a leading "/") are not folders.
    const segments = (artifact.path ?? "").split("/").filter(Boolean)
    if (segments.length < 2) {
      loose.push(artifact)
      continue
    }

    let level = roots
    let parent: FolderDraft | undefined
    for (const segment of segments.slice(0, -1)) {
      const path = parent ? `${parent.path}/${segment}` : segment
      let node = level.get(segment)
      if (!node) {
        node = draftFolder(path, segment)
        level.set(segment, node)
      }
      parent = node
      level = node.children
    }
    parent?.files.push(artifact)
  }

  return {
    folders: [...roots.values()]
      .sort((left, right) => left.name.localeCompare(right.name))
      .map(finalizeFolder),
    loose,
  }
}

type V2FileDirectoryListProps = {
  variant: "main" | "sidebar"
  limit?: number
  onNavigate?: () => void
}

function categoryIcon(category: V2FileCategory): V2IconName {
  if (category === "recents") return "clock"
  if (category === "projects") return "projects-folder"
  if (category === "images") return "image"
  if (category === "audio") return "mic"
  return "docs-folder"
}

function artifactLabel(artifact: AgentArtifact): string {
  return artifact.title || artifact.originalFilename || artifact.path
}

function artifactPreviewURL(artifact: AgentArtifact): string {
  if (!isImageArtifact(artifact)) return ""
  const value =
    artifact.previewURL || artifact.fileURL || artifact.downloadURL || ""
  if (!value) return ""
  try {
    const url = new URL(value, window.location.href)
    return ["http:", "https:", "blob:"].includes(url.protocol) ? url.href : ""
  } catch {
    return ""
  }
}

function emptyDescription(category: V2FileCategory): string {
  if (category === "recents")
    return "Files you open will appear here, newest first."
  if (category === "projects")
    return "Projects Ditto builds for you will appear here."
  if (category === "images")
    return "Generated and shared images will appear here."
  if (category === "audio")
    return "Audio files and recordings will appear here."
  return "Documents you create, upload, or share will appear here."
}

export default function V2FileDirectoryList(props: V2FileDirectoryListProps) {
  const t = useT()
  let listRef: HTMLDivElement | undefined
  onMount(() => {
    const dispose = createV2ListMotion(() => listRef)
    onCleanup(dispose)
  })
  const directory = useV2FilesDirectory()
  const isSidebar = () => props.variant === "sidebar"
  const artifacts = () =>
    props.limit == null
      ? directory.artifacts()
      : directory.artifacts().slice(0, props.limit)
  const projects = () =>
    props.limit == null
      ? directory.projects()
      : directory.projects().slice(0, props.limit)
  const stateClass = () =>
    isSidebar() ? "v2-sidebar-state" : "v2-directory-state"

  const createFile = (): void => {
    directory.showCreate()
    props.onNavigate?.()
  }
  const openArtifact = (artifact: AgentArtifact): void => {
    directory.openArtifact(artifact)
    props.onNavigate?.()
  }
  const openProject = async (
    project: ReturnType<typeof projects>[number]
  ): Promise<void> => {
    await directory.openProject(project)
    props.onNavigate?.()
  }

  const artifactDetail = (artifact: AgentArtifact): string =>
    directory.sort() === "size"
      ? formatV2FileSize(artifact.sizeBytes)
      : directory.category() === "recents"
        ? formatV2FileUsedAt(directory.recentAccessedAt(artifact), t)
        : formatV2FileUpdatedAt(artifact.updatedAt || artifact.createdAt, t)

  const fileRows = (items: () => AgentArtifact[], depth = 0) => (
    <For each={items()}>
      {(artifact) => (
        <V2FileDirectoryRow
          class={isSidebar() ? "is-sidebar" : undefined}
          depth={depth}
          icon={v2ArtifactIcon(artifact, directory.category())}
          kind={v2FileKind(artifact)}
          previewURL={isSidebar() ? undefined : artifactPreviewURL(artifact)}
          title={artifactLabel(artifact)}
          detail={
            isSidebar()
              ? artifactDetail(artifact)
              : [
                  artifact.createdByName ||
                    directory.agentDisplayName(artifact.agentId),
                  v2FileKind(artifact),
                  formatV2FileSize(artifact.sizeBytes),
                ]
                  .filter(Boolean)
                  .join(" · ")
          }
          layoutKey={v2FileIdentity(artifact)}
          location={isSidebar() ? undefined : v2FileFolder(artifact)}
          addedAt={artifact.createdAt}
          onLocation={() =>
            directory.selectFolderFilter(v2FileFolder(artifact))
          }
          starred={directory.isStarred(artifact)}
          onToggleStarred={
            isSidebar() ? undefined : () => directory.toggleStarred(artifact)
          }
          selected={
            directory.previewTarget()?.artifactId === artifact.id &&
            directory.previewTarget()?.agentId === artifact.agentId
          }
          onClick={() => openArtifact(artifact)}
          actions={
            isSidebar() ? undefined : (
              <V2FileRowMenu
                artifact={artifact}
                onOpen={() => openArtifact(artifact)}
              />
            )
          }
        />
      )}
    </For>
  )

  const emptyReason = (): "filtered" | "search" | "empty" => {
    if (directory.query().trim()) return "search"
    if (directory.filtersActive()) return "filtered"
    return "empty"
  }
  const canCreateInCategory = () =>
    directory.category() !== "projects" && directory.category() !== "recents"

  return (
    <div
      ref={(element) => {
        listRef = element
      }}
      class={
        isSidebar() ? "v2-sidebar-compact-list is-file-list" : "v2-file-list"
      }
      classList={{
        "is-empty": !isSidebar() && directory.categoryEmpty(),
        "is-grid": !isSidebar() && directory.layout() === "grid",
      }}
      aria-label={`${directory.categoryLabel()} files`}
    >
      <Show when={!isSidebar()}>
        <p class="v2-file-result-count" aria-live="polite" aria-atomic="true">
          {directory.categoryPending()
            ? "Loading files…"
            : `${artifacts().length + projects().length}${directory.hasMoreFiles() ? "+" : ""} ${artifacts().length + projects().length === 1 && !directory.hasMoreFiles() ? "file" : "files"}${directory.filtersActive() ? " matching" : ""}`}
        </p>
        <Show
          when={!directory.categoryEmpty() && directory.layout() === "list"}
        >
          <div class="v2-file-column-headings" aria-hidden="true">
            <span>Name</span>
            <span>Folder</span>
            <span>Added</span>
            <span />
            <span />
          </div>
        </Show>
      </Show>
      <Switch>
        <Match when={directory.categoryPending()}>
          <div class={stateClass()} role="status">
            Loading {directory.categoryLabel().toLowerCase()}…
          </div>
        </Match>
        {/*
          A filter still walking the feed has not finished looking, so it has
          not yet earned the right to say "no files from Telegram".
        */}
        <Match when={directory.filterDraining() && directory.categoryEmpty()}>
          <div class={stateClass()} role="status">
            Searching {directory.categoryLabel().toLowerCase()} from{" "}
            {directory.agentFilter() !== null
              ? directory.agentFilterLabel()
              : directory.sourceFilterLabel()}
            …
          </div>
        </Match>
        <Match when={directory.categoryError() && directory.categoryEmpty()}>
          <div class={`${stateClass()} is-error`} role="alert">
            <span>{directory.categoryLabel()} could not be loaded.</span>
            <button
              type="button"
              class="v2-file-empty-clear"
              onClick={directory.retryListing}
            >
              {t(msg("Try again"))}
            </button>
          </div>
        </Match>
        <Match when={directory.categoryEmpty() && emptyReason() !== "empty"}>
          <div class={stateClass()}>
            {directory.starredOnly()
              ? "No starred files match these filters."
              : directory.folderFilter() !== null
                ? `No matching files in ${directory.folderFilter() || "Top level"}.`
                : directory.agentFilter() !== null
                  ? `No files from ${directory.agentFilterLabel()}.`
                  : emptyReason() === "filtered" &&
                      directory.sourceFilterLabel()
                    ? `No files match ${directory.sourceFilterLabel()}.`
                    : "No matching files."}
            <button
              type="button"
              class="v2-file-empty-clear"
              onClick={directory.clearFilters}
            >
              Clear filters
            </button>
          </div>
        </Match>
        <Match when={directory.categoryEmpty()}>
          <Show
            when={!isSidebar()}
            fallback={
              <button
                type="button"
                class="v2-sidebar-empty-action"
                disabled={!canCreateInCategory()}
                onClick={canCreateInCategory() ? createFile : undefined}
              >
                <V2Icon name={categoryIcon(directory.category())} />
                <span>
                  <strong>
                    {!canCreateInCategory()
                      ? `No ${directory.categoryLabel().toLowerCase()} yet`
                      : `Add ${directory.categoryLabel().toLowerCase()}`}
                  </strong>
                  <small>
                    {!canCreateInCategory()
                      ? emptyDescription(directory.category())
                      : "Create or upload into this workspace"}
                  </small>
                </span>
              </button>
            }
          >
            <section class="v2-files-zero">
              <span aria-hidden="true">
                <V2Icon name={categoryIcon(directory.category())} />
              </span>
              <h2>No {directory.categoryLabel().toLowerCase()} yet</h2>
              <p>{emptyDescription(directory.category())}</p>
              <Show when={canCreateInCategory()}>
                <button type="button" onClick={createFile}>
                  Create or upload
                </button>
              </Show>
            </section>
          </Show>
        </Match>
        <Match
          when={
            directory.category() === "projects" &&
            (projects().length > 0 || artifacts().length > 0)
          }
        >
          <For each={projects()}>
            {(project) => (
              <V2FileDirectoryRow
                class={isSidebar() ? "is-sidebar" : undefined}
                disabled={directory.openingProject() === project.projectDir}
                icon="folder"
                kind={project.projectType === "app" ? "APP" : "CODE"}
                title={project.name}
                detail={[
                  project.description,
                  `${project.fileCount} ${project.fileCount === 1 ? "file" : "files"}`,
                  directory.agentDisplayName(project.agentId),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                layoutKey={`project:${project.agentId}:${project.projectDir}`}
                location={isSidebar() ? undefined : project.projectDir}
                addedAt={project.createdAt}
                onLocation={() => void openProject(project)}
                actions={
                  isSidebar() ? undefined : (
                    <span class="v2-file-project-spacer" />
                  )
                }
                onClick={() => void openProject(project)}
              />
            )}
          </For>
          {fileRows(artifacts)}
        </Match>
        <Match
          when={directory.category() !== "projects" && artifacts().length > 0}
        >
          {fileRows(artifacts)}
        </Match>
      </Switch>
      {/*
        The feed is keyset-paginated, so without this only the first page is
        ever reachable. The sentinel pages as the list is scrolled (and stays a
        real, focusable button for keyboard users and for lists too short to
        scroll), which is what a file browser with more than 100 files needs —
        a single footer button meant the rest of the corpus was one click deep,
        forever.
      */}
      <Show when={directory.hasMoreFiles()}>
        <InfiniteListSentinel
          class="v2-file-load-more-sentinel"
          hasMore={directory.hasMoreFiles}
          isFetching={directory.loadingMoreFiles}
          fetchNext={directory.loadMoreFiles}
          label={t(msg("files"))}
        />
      </Show>
      <Show
        when={
          directory.category() === "projects" &&
          directory.categoryError() &&
          !directory.categoryEmpty()
        }
      >
        <div class={`${stateClass()} is-error`} role="alert">
          <span>
            Some projects could not be loaded. Showing available items.
          </span>
          <button
            type="button"
            class="v2-file-empty-clear"
            onClick={directory.retryListing}
          >
            {t(msg("Try again"))}
          </button>
        </div>
      </Show>
      <Show when={directory.projectError()}>
        <div class={`${stateClass()} is-error`} role="alert">
          {directory.projectError()}
        </div>
      </Show>
    </div>
  )
}
