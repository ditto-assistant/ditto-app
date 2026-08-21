import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import {
  formatV2FileSize,
  formatV2FileUpdatedAt,
  formatV2FileUsedAt,
  V2FileDirectoryRow,
  v2FileKind,
} from "@/components/v2/V2FileDirectoryControls"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import type { V2FileCategory } from "@/components/v2/v2FilesState"
import V2FileRowMenu from "@/components/v2/V2FileRowMenu"
import { useThreads } from "@/hooks/useThreads"
import {
  artifactExtension,
  isAudioArtifact,
  isCsvArtifact,
  isDocxArtifact,
  isImageArtifact,
  isPdfArtifact,
} from "@/lib/artifactTypes"

/**
 * Artifact paths carry their folder in the path itself ("notes/q3/plan.md").
 * The flat list threw that away, so 1253 Docs arrived as one undifferentiated
 * run. Group by the leading directory and keep root-level files ungrouped.
 */
type V2FileFolder = {
  name: string
  artifacts: AgentArtifact[]
  /** Distinct agents that own files in this folder, in first-seen order. */
  agentIds: string[]
}

export function v2GroupArtifactsByFolder(artifacts: AgentArtifact[]): {
  folders: V2FileFolder[]
  loose: AgentArtifact[]
} {
  const folders = new Map<string, AgentArtifact[]>()
  const loose: AgentArtifact[] = []

  for (const artifact of artifacts) {
    const path = artifact.path ?? ""
    const separator = path.lastIndexOf("/")
    if (separator <= 0) {
      loose.push(artifact)
      continue
    }
    const name = path.slice(0, separator)
    const bucket = folders.get(name)
    if (bucket) bucket.push(artifact)
    else folders.set(name, [artifact])
  }

  // A folder holding a single file is pure indirection — one extra tap to
  // reach one thing. Agent-generated paths produce these by the hundred
  // (messages/<uuid>/input-1), so those files are surfaced directly instead.
  const grouped: V2FileFolder[] = []
  for (const [name, items] of folders) {
    if (items.length < 2) {
      loose.push(...items)
      continue
    }
    grouped.push({
      name,
      artifacts: items,
      agentIds: [...new Set(items.map((item) => item.agentId))],
    })
  }

  return {
    folders: grouped.sort((left, right) => left.name.localeCompare(right.name)),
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
  const directory = useV2FilesDirectory()
  const { sessions } = useThreads()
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

  // Folders only make sense in the roomy main pane, and only when the list is
  // not already narrowed by a search term the user typed.
  const grouped = createMemo(() => v2GroupArtifactsByFolder(artifacts()))

  // Prod badges each folder with the agent(s) whose files it holds: one agent
  // by name, two named and joined, three or more counted.
  const agentNames = createMemo(() => {
    const names = new Map<string, string>()
    for (const session of sessions()) {
      if (session.title) names.set(session.id, session.title)
    }
    return names
  })
  const agentLabel = (agentIds: string[]): string => {
    if (agentIds.length === 0) return "Main Agent"
    if (agentIds.length > 2) return `${agentIds.length} agents`
    const names = agentIds.map(
      (agentId) => agentNames().get(agentId) ?? "Main Agent"
    )
    return names.length === 1 ? names[0] : `${names[0]} and ${names[1]}`
  }
  const showFolders = () =>
    !isSidebar() && !directory.query().trim() && grouped().folders.length > 0
  const [expanded, setExpanded] = createSignal<ReadonlySet<string>>(new Set())
  const isExpanded = (name: string) => expanded().has(name)
  const toggleFolder = (name: string): void => {
    setExpanded((current) => {
      const next = new Set(current)
      if (!next.delete(name)) next.add(name)
      return next
    })
  }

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
        ? formatV2FileUsedAt(directory.recentAccessedAt(artifact))
        : formatV2FileUpdatedAt(artifact.updatedAt || artifact.createdAt)

  const fileRows = (items: AgentArtifact[], depth = 0) => (
    <For each={items}>
      {(artifact) => (
        <V2FileDirectoryRow
          class={isSidebar() ? "is-sidebar" : undefined}
          depth={depth}
          icon={v2ArtifactIcon(artifact, directory.category())}
          kind={v2FileKind(artifact)}
          previewURL={isSidebar() ? undefined : artifactPreviewURL(artifact)}
          title={artifactLabel(artifact)}
          detail={artifactDetail(artifact)}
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
    if (directory.sourceFilter() !== "all") return "filtered"
    return "empty"
  }
  const canCreateInCategory = () =>
    directory.category() !== "projects" && directory.category() !== "recents"

  return (
    <div
      class={
        isSidebar() ? "v2-sidebar-compact-list is-file-list" : "v2-file-list"
      }
      classList={{ "is-empty": !isSidebar() && directory.categoryEmpty() }}
      aria-label={`${directory.categoryLabel()} files`}
    >
      <Switch>
        <Match when={directory.categoryPending()}>
          <div class={stateClass()} role="status">
            Loading {directory.categoryLabel().toLowerCase()}…
          </div>
        </Match>
        <Match when={directory.categoryError() && directory.categoryEmpty()}>
          <div class={`${stateClass()} is-error`}>
            {directory.categoryLabel()} could not be loaded.
          </div>
        </Match>
        <Match when={directory.categoryEmpty() && emptyReason() !== "empty"}>
          <div class={stateClass()}>
            {emptyReason() === "filtered" && directory.sourceFilterLabel()
              ? `No files match ${directory.sourceFilterLabel()}.`
              : "No matching files."}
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
          when={directory.category() === "projects" && projects().length > 0}
        >
          <For each={projects()}>
            {(project) => (
              <V2FileDirectoryRow
                class={isSidebar() ? "is-sidebar" : undefined}
                disabled={directory.openingProject() === project.projectDir}
                icon="folder"
                kind={project.projectType === "app" ? "APP" : "CODE"}
                title={project.name}
                detail={`${project.fileCount} ${
                  project.fileCount === 1 ? "file" : "files"
                }`}
                onClick={() => void openProject(project)}
              />
            )}
          </For>
        </Match>
        <Match
          when={directory.category() !== "projects" && artifacts().length > 0}
        >
          <Show when={showFolders()} fallback={fileRows(artifacts())}>
            <For each={grouped().folders}>
              {(folder) => (
                <>
                  <V2FileDirectoryRow
                    class={isSidebar() ? "is-sidebar" : undefined}
                    icon="folder"
                    kind="DIR"
                    title={folder.name}
                    detail={`${agentLabel(folder.agentIds)} · ${
                      folder.artifacts.length
                    } ${folder.artifacts.length === 1 ? "file" : "files"}`}
                    label={`${isExpanded(folder.name) ? "Collapse" : "Expand"} ${folder.name}`}
                    onClick={() => toggleFolder(folder.name)}
                  />
                  <Show when={isExpanded(folder.name)}>
                    {fileRows(folder.artifacts, 1)}
                  </Show>
                </>
              )}
            </For>
            {fileRows(grouped().loose)}
          </Show>
        </Match>
      </Switch>
      <Show when={directory.projectError()}>
        <div class={`${stateClass()} is-error`} role="alert">
          {directory.projectError()}
        </div>
      </Show>
    </div>
  )
}
