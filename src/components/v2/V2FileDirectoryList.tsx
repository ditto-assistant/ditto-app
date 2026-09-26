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
import {
  artifactExtension,
  isAudioArtifact,
  isCsvArtifact,
  isDocxArtifact,
  isImageArtifact,
  isPdfArtifact,
} from "@/lib/artifactTypes"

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

const V2_WRAPPED_FILE_EXTENSIONS = new Set([
  "7z",
  "c",
  "cpp",
  "css",
  "csv",
  "go",
  "h",
  "hpp",
  "htm",
  "html",
  "java",
  "js",
  "jpeg",
  "jpg",
  "json",
  "jsx",
  "kt",
  "log",
  "mjs",
  "pdf",
  "php",
  "png",
  "ppt",
  "pptx",
  "py",
  "rar",
  "rb",
  "rs",
  "scss",
  "sh",
  "sql",
  "svg",
  "swift",
  "tiff",
  "toml",
  "ts",
  "tsx",
  "txt",
  "xls",
  "xlsx",
  "xml",
  "yaml",
  "yml",
  "webp",
  "zip",
])

const V2_VIDEO_EXTENSIONS = new Set([
  "avi",
  "m4v",
  "mkv",
  "mov",
  "mp4",
  "mpeg",
  "mpg",
  "webm",
])

const V2_FILE_ICON_BY_EXTENSION: Partial<Record<string, V2IconName>> = {
  "7z": "file-zip",
  aac: "file-audio",
  avif: "file-image",
  bmp: "file-image",
  css: "file-css",
  csv: "file-csv",
  doc: "file-doc",
  docx: "file-doc",
  flac: "file-audio",
  gif: "file-image",
  gz: "file-zip",
  heic: "file-image",
  heif: "file-image",
  htm: "file-html",
  html: "file-html",
  jpeg: "file-image",
  jpg: "file-image",
  less: "file-css",
  m4a: "file-audio",
  markdown: "file-md",
  md: "file-md",
  mdx: "file-md",
  mp3: "file-audio",
  ods: "file-spreadsheet",
  oga: "file-audio",
  ogg: "file-audio",
  odp: "file-ppt",
  odt: "file-doc",
  opus: "file-audio",
  pdf: "file-pdf",
  pcm: "file-audio",
  png: "file-image",
  ppt: "file-ppt",
  pptx: "file-ppt",
  rar: "file-rar",
  rtf: "file-text",
  sass: "file-css",
  scss: "file-css",
  svg: "file-image",
  tar: "file-zip",
  tgz: "file-zip",
  tif: "file-image",
  tiff: "file-image",
  txt: "file-text",
  wav: "file-audio",
  weba: "file-audio",
  webp: "file-image",
  xls: "file-xls",
  xlsm: "file-xls",
  xlsx: "file-xls",
  xml: "file-xml",
  zip: "file-zip",
}

const V2_CODE_EXTENSIONS = new Set([
  "bash",
  "c",
  "cjs",
  "cpp",
  "cs",
  "go",
  "h",
  "hpp",
  "java",
  "js",
  "json",
  "jsonl",
  "jsx",
  "kt",
  "kts",
  "mjs",
  "php",
  "py",
  "rb",
  "rs",
  "sh",
  "sql",
  "swift",
  "toml",
  "ts",
  "tsx",
  "vue",
  "yaml",
  "yml",
])

export function v2ArtifactIcon(
  artifact: AgentArtifact,
  category: V2FileCategory
): V2IconName {
  const source = (
    artifact.originalFilename ||
    artifact.path ||
    artifact.title
  ).toLowerCase()
  const storedExtension = artifactExtension(artifact)
  const fileType = artifact.fileType.toLowerCase()
  const contentType = artifact.contentType.toLowerCase().split(";")[0]?.trim()
  const wrappedExtension = source.match(/\.([a-z0-9]+)\.md(?:[?#].*)?$/)?.[1]
  const extension =
    wrappedExtension && V2_WRAPPED_FILE_EXTENSIONS.has(wrappedExtension)
      ? wrappedExtension
      : storedExtension

  if (contentType.startsWith("video/") || V2_VIDEO_EXTENSIONS.has(extension))
    return "file-video"
  if (isImageArtifact(artifact)) return "file-image"
  if (isAudioArtifact(artifact)) return "file-audio"
  if (isPdfArtifact(artifact)) return "file-pdf"
  if (isDocxArtifact(artifact)) return "file-doc"
  if (isCsvArtifact(artifact)) return "file-csv"

  const extensionIcon = V2_FILE_ICON_BY_EXTENSION[extension]
  if (extensionIcon) return extensionIcon
  if (V2_CODE_EXTENSIONS.has(extension)) return "file-code"
  const declaredTypeIcon = V2_FILE_ICON_BY_EXTENSION[fileType]
  if (declaredTypeIcon) return declaredTypeIcon

  if (contentType === "text/html") return "file-html"
  if (contentType === "text/markdown") return "file-md"
  if (
    contentType === "text/css" ||
    contentType === "text/x-scss" ||
    contentType === "text/x-less"
  )
    return "file-css"
  if (contentType === "application/xml" || contentType === "text/xml")
    return "file-xml"
  if (
    contentType.includes("spreadsheet") ||
    contentType.includes("excel") ||
    contentType.includes("opendocument.spreadsheet")
  )
    return "file-spreadsheet"
  if (
    contentType.includes("presentation") ||
    contentType.includes("powerpoint") ||
    contentType.includes("opendocument.presentation")
  )
    return "file-ppt"
  if (contentType.includes("zip") || contentType.includes("compressed"))
    return "file-zip"
  if (contentType.includes("rar")) return "file-rar"

  if (
    contentType.includes("json") ||
    contentType.includes("javascript") ||
    contentType.startsWith("text/x-")
  )
    return "file-code"
  if (contentType.startsWith("text/")) return "file-text"

  if (category === "images") return "file-image"
  if (category === "audio") return "file-audio"
  return "file-unknown"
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
          <div class={`${stateClass()} is-error`}>
            {directory.categoryLabel()} could not be loaded.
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
          Some projects could not be loaded. Showing available items.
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
