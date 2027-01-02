import { libraryThumbnailURL } from "./libraryThumbnail"
import {
  type Accessor,
  createSignal,
  For,
  Match,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import { createListMotion } from "../shell/listMotion"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import { BrandIcon, type IconName } from "@/components/shell/Brand"
import {
  FileDirectoryRow,
  fileKind,
  formatFileUpdatedAt,
  formatFileUsedAt,
} from "@/components/files/FileDirectoryControls"
import { knownFileSize } from "@/components/files/fileSize"
import { useFilesDirectory } from "@/components/files/FilesDirectory"
import { fileFolder, fileIdentity } from "@/lib/filePreferences"
import type {
  FileCategory,
  ProjectRow,
  ProjectSummary,
} from "@/components/files/filesState"
import FileRowMenu from "@/components/files/FileRowMenu"
import AppProjectMenu from "@/components/files/AppProjectMenu"
import { msg, useT } from "@/i18n"
import { isImageArtifact } from "@/lib/artifactTypes"
import { moveFocusFromPressed } from "@/lib/restoreFocusIfDropped"
import { artifactIcon } from "@/components/files/fileIcons"

export { artifactIcon }

/**
 * Artifact paths carry their folder in the path itself ("notes/q3/plan.md"),
 * so the directory is reconstructed as a real tree: only top-level folders sit
 * at the root, and descendants appear when their parent is expanded. Grouping
 * by the whole parent path instead listed every nested directory as its own
 * root row ("ditto-app" next to "ditto-app/cmd/worker"), which is not how a
 * file browser reads.
 */
export type FileTreeNode = {
  /** Full path of this folder ("ditto-app/cmd"); unique, so it keys expansion. */
  path: string
  /** Segment(s) this row owns — collapsed chains show as "a/b". */
  name: string
  folders: FileTreeNode[]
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

function finalizeFolder(draft: FolderDraft): FileTreeNode {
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

export function groupArtifactsByFolder(artifacts: AgentArtifact[]): {
  folders: FileTreeNode[]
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

type FileDirectoryListProps = {
  variant: "main" | "sidebar"
  limit?: number
  onNavigate?: () => void
  /** Takes focus when keyboard retry or clearing filters removes the pressed button. */
  searchField?: () => HTMLInputElement | undefined
}

function categoryIcon(category: FileCategory): IconName {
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
  return libraryThumbnailURL(artifact)
}

function asProject(row: ProjectRow): ProjectSummary | undefined {
  return row.kind === "project" ? row.project : undefined
}

function asRuns(
  row: ProjectRow
): Extract<ProjectRow, { kind: "runs" }> | undefined {
  return row.kind === "runs" ? row : undefined
}

/** Runs on one repository share its name, so a run is told by its time. */
function runTitle(run: ProjectSummary): string {
  const time = Date.parse(run.updatedAt || run.createdAt)
  return Number.isFinite(time)
    ? new Date(time).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : run.name
}

function emptyDescription(category: FileCategory): string {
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

export default function FileDirectoryList(props: FileDirectoryListProps) {
  const t = useT()
  let listRef: HTMLDivElement | undefined
  onSettled(() => {
    return createListMotion(() => listRef)
  })
  const directory = useFilesDirectory()
  const retryListing = (event: MouseEvent) => {
    if (event.currentTarget === document.activeElement)
      moveFocusFromPressed(event, { field: props.searchField?.() })
    directory.retryListing()
  }
  const isSidebar = () => props.variant === "sidebar"
  const artifacts = () =>
    props.limit == null
      ? directory.artifacts()
      : directory.artifacts().slice(0, props.limit)
  const projectRows = () =>
    props.limit == null
      ? directory.projectRows()
      : directory.projectRows().slice(0, props.limit)
  const [openRuns, setOpenRuns] = createSignal<ReadonlySet<string>>(new Set())
  const toggleRuns = (key: string): void => {
    const next = new Set(openRuns())
    if (!next.delete(key)) next.add(key)
    setOpenRuns(next)
  }
  const stateClass = () => (isSidebar() ? "sidebar-state" : "directory-state")

  const createFile = (): void => {
    directory.showCreate()
    props.onNavigate?.()
  }
  const openArtifact = (artifact: AgentArtifact): void => {
    directory.openArtifact(artifact)
    props.onNavigate?.()
  }
  const openProject = async (project: ProjectSummary): Promise<void> => {
    await directory.openProject(project)
    props.onNavigate?.()
  }

  const rowCount = () => artifacts().length + projectRows().length

  const artifactDetail = (artifact: AgentArtifact): string =>
    directory.sort() === "size"
      ? knownFileSize(artifact.sizeBytes) || "—"
      : directory.category() === "recents"
        ? formatFileUsedAt(directory.recentAccessedAt(artifact), t)
        : formatFileUpdatedAt(artifact.updatedAt || artifact.createdAt, t)

  const fileRows = (items: () => AgentArtifact[], depth = 0) => (
    <For each={items()} keyed={fileIdentity}>
      {(artifact) => (
        <FileDirectoryRow
          class={isSidebar() ? "is-sidebar" : undefined}
          depth={depth}
          icon={artifactIcon(artifact(), directory.category())}
          kind={fileKind(artifact())}
          previewURL={isSidebar() ? undefined : artifactPreviewURL(artifact())}
          title={artifactLabel(artifact())}
          detail={
            isSidebar()
              ? artifactDetail(artifact())
              : [
                  artifact().createdByName ||
                    directory.agentDisplayName(artifact().agentId),
                  fileKind(artifact()),
                  knownFileSize(artifact().sizeBytes),
                ]
                  .filter(Boolean)
                  .join(" · ")
          }
          layoutKey={fileIdentity(artifact())}
          location={isSidebar() ? undefined : fileFolder(artifact())}
          addedAt={artifact().createdAt}
          onLocation={() =>
            directory.selectFolderFilter(fileFolder(artifact()))
          }
          starred={directory.isStarred(artifact())}
          onToggleStarred={
            isSidebar() ? undefined : () => directory.toggleStarred(artifact())
          }
          selected={
            directory.previewTarget()?.artifactId === artifact().id &&
            directory.previewTarget()?.agentId === artifact().agentId
          }
          onClick={() => openArtifact(artifact())}
          actions={
            isSidebar() ? undefined : (
              <FileRowMenu
                artifact={artifact()}
                onOpen={() => openArtifact(artifact())}
                folders={directory.knownFolders}
              />
            )
          }
        />
      )}
    </For>
  )

  const agentNames = (runs: readonly ProjectSummary[]): string => {
    const names = new Set(
      runs.map((run) => directory.agentDisplayName(run.agentId))
    )
    return names.size === 1 ? [...names][0] : ""
  }

  /** `run` is a row under its repository, named by when it ran. */
  const projectRow = (project: Accessor<ProjectSummary>, run = false) => (
    <FileDirectoryRow
      class={isSidebar() ? "is-sidebar" : undefined}
      depth={run ? 1 : undefined}
      disabled={directory.openingProject() === project().projectDir}
      icon="folder"
      kind={project().projectType === "app" ? "APP" : "CODE"}
      title={run ? runTitle(project()) : project().name}
      detail={[
        project().description,
        `${project().fileCount} ${project().fileCount === 1 ? "file" : "files"}`,
        directory.agentDisplayName(project().agentId),
      ]
        .filter(Boolean)
        .join(" · ")}
      layoutKey={`project:${project().agentId}:${project().projectDir}`}
      location={isSidebar() ? undefined : project().projectDir}
      addedAt={project().createdAt}
      onLocation={() => void openProject(project())}
      actions={
        isSidebar() ? undefined : (
          <Show
            when={
              project().projectType === "app" && directory.canPublishProjects()
            }
            fallback={<span class="file-project-spacer" />}
          >
            <AppProjectMenu project={project()} />
          </Show>
        )
      }
      onClick={() => void openProject(project())}
    />
  )

  const runsRow = (row: Accessor<Extract<ProjectRow, { kind: "runs" }>>) => {
    const count = () =>
      t(msg("{{count}} Ditto Code tasks"), { count: row().runs.length })
    const open = () => openRuns().has(row().key)
    return (
      <>
        <FileDirectoryRow
          class={isSidebar() ? "is-sidebar" : undefined}
          icon="folder"
          kind="CODE"
          title={row().name}
          label={`${row().name}, ${count()}`}
          detail={[count(), agentNames(row().runs)].filter(Boolean).join(" · ")}
          expanded={open()}
          layoutKey={row().key}
          location={isSidebar() ? undefined : row().folder}
          addedAt={row().runs[0].createdAt}
          onLocation={() => toggleRuns(row().key)}
          actions={
            isSidebar() ? undefined : <span class="file-project-spacer" />
          }
          onClick={() => toggleRuns(row().key)}
        />
        <Show when={open()}>
          <For
            each={row().runs}
            keyed={(run) => `${run.agentId}:${run.projectDir}`}
          >
            {(run) => projectRow(run, true)}
          </For>
        </Show>
      </>
    )
  }

  /** What the list shows, in words: a folder of yours holds files. */
  const contentLabel = () =>
    directory.ownFolder() !== null
      ? "files"
      : directory.categoryLabel().toLowerCase()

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
      class={[
        isSidebar() ? "sidebar-compact-list is-file-list" : "file-list",
        {
          "is-empty": !isSidebar() && directory.categoryEmpty(),
          "is-grid": !isSidebar() && directory.layout() === "grid",
        },
      ]}
      aria-label={`${directory.ownFolder() ?? directory.categoryLabel()} files`}
    >
      <Show when={!isSidebar()}>
        <p class="file-result-count" aria-live="polite" aria-atomic="true">
          {directory.categoryPending()
            ? "Loading files…"
            : `${rowCount()}${directory.hasMoreFiles() ? "+" : ""} ${rowCount() === 1 && !directory.hasMoreFiles() ? "file" : "files"}${directory.filtersActive() ? " matching" : ""}`}
        </p>
        <Show
          when={!directory.categoryEmpty() && directory.layout() === "list"}
        >
          <div class="file-column-headings" aria-hidden="true">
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
            Loading {contentLabel()}…
          </div>
        </Match>
        {/*
          A filter still walking the feed has not finished looking, so it has
          not yet earned the right to say "no files from Telegram".
        */}
        <Match when={directory.filterDraining() && directory.categoryEmpty()}>
          <div class={stateClass()} role="status">
            <Show
              when={directory.ownFolder() === null}
              fallback={`Loading ${contentLabel()}…`}
            >
              Searching {contentLabel()} from{" "}
              {directory.agentFilter() !== null
                ? directory.agentFilterLabel()
                : directory.sourceFilterLabel()}
              …
            </Show>
          </div>
        </Match>
        <Match when={directory.categoryError() && directory.categoryEmpty()}>
          <div class={`${stateClass()} is-error`} role="alert">
            <span>
              {directory.ownFolder() ?? directory.categoryLabel()} could not be
              loaded.
            </span>
            <button
              type="button"
              class="file-empty-clear"
              onClick={retryListing}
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
              class="file-empty-clear"
              onClick={(event) => {
                moveFocusFromPressed(event, { field: props.searchField?.() })
                directory.clearFilters()
              }}
            >
              Clear filters
            </button>
          </div>
        </Match>
        <Match
          when={directory.categoryEmpty() && directory.ownFolder() !== null}
        >
          <div class={stateClass()}>{t(msg("This folder is empty"))}</div>
        </Match>
        <Match when={directory.categoryEmpty()}>
          <Show
            when={!isSidebar()}
            fallback={
              <button
                type="button"
                class="sidebar-empty-action"
                disabled={!canCreateInCategory()}
                onClick={canCreateInCategory() ? createFile : undefined}
              >
                <BrandIcon name={categoryIcon(directory.category())} />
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
            <section class="files-zero">
              <span aria-hidden="true">
                <BrandIcon name={categoryIcon(directory.category())} />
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
        <Match when={directory.category() === "projects" && rowCount() > 0}>
          <For each={projectRows()} keyed={(row) => row.key}>
            {(row) => (
              <Switch>
                <Match when={asProject(row())}>
                  {(project) => projectRow(project)}
                </Match>
                <Match when={asRuns(row())}>{(runs) => runsRow(runs)}</Match>
              </Switch>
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
          class="file-load-more-sentinel"
          hasMore={directory.hasMoreFiles}
          isFetching={directory.loadingMoreFiles}
          fetchNext={directory.loadMoreFiles}
          label={t(msg("files"))}
          loadLabel={t(msg("Load more files"))}
          loadAriaLabel={t(msg("Load more files"))}
          hideButtonWhileAuto
          maxAutoPages={Infinity}
          // Pages that add no rows must not run through the whole Library.
          maxAutoPagesPerScroll={5}
          resetKey={directory.listKey}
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
          <button type="button" class="file-empty-clear" onClick={retryListing}>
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
