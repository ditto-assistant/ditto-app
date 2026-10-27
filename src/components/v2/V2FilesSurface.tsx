import {
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  Match,
  on,
  onCleanup,
  Show,
  Suspense,
  Switch,
} from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { SidebarErrorBoundary } from "@/components/SidebarErrorBoundary"
import { V2SubjectDirectory } from "@/components/SubjectSurface"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import { msg, useT } from "@/i18n"
import {
  V2FileFilterMenu,
  v2FileKind,
  V2FileLayoutToggle,
  V2FileLibraryToolbar,
} from "@/components/v2/V2FileDirectoryControls"
import V2FileDirectoryList from "@/components/v2/V2FileDirectoryList"
import V2FilePreview from "@/components/v2/V2FilePreview"
import V2Library from "@/components/v2/V2Library"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import V2MemoryGraphFiles from "@/components/v2/V2MemoryGraphFiles"
import {
  filesMemoryView,
  filesReturnSurface,
  mainSurface,
  requestAgentTasks,
  requestFiles,
  returnFromFiles,
  setFilesMemoryView,
} from "@/hooks/useHomeScreen"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import {
  useWorkspaceDirectory,
  workspaceLabel,
} from "@/hooks/useWorkspaceDirectory"
import {
  isAudioArtifact,
  isImageArtifact,
  safeBrowserURL,
} from "@/lib/artifactTypes"
import {
  advanceCriticallyDampedCarousel,
  projectedCarouselTarget,
  smoothCircularOrbitPosition,
} from "@/lib/circular-scroll"
import { V2_DESKTOP_MEDIA_QUERY } from "@/lib/v2Shell"
import { interfaceSpatialMotionAllowed } from "@/lib/interfaceMotion"
import {
  deferSurfaceLeave,
  runAfterSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import {
  v2ArtifactMatchesCategory,
  type V2FileCategory,
} from "@/components/v2/v2FilesState"

import "./V2StudioDirectories.css"
import "./V2StudioFilesLibrary.css"

const MemoryMapView = lazy(
  () => import("@/components/memories/MemoryGraphOverview")
)

export default function V2FilesSurface() {
  const t = useT()
  const isDesktop = useMediaQuery(V2_DESKTOP_MEDIA_QUERY)
  const isWide = useMediaQuery("(min-width: 1280px)")
  const directory = useV2FilesDirectory()
  const memoriesSelected = () => filesMemoryView() !== "closed"
  const memoryGraphOpen = () => filesMemoryView() === "graph"
  const canReturnToTasks = () => filesReturnSurface() === "agent-tasks"
  const canReturnToConversation = () =>
    ["chat", "new-chat", "temporary"].includes(filesReturnSurface())

  return (
    <section
      class="v2-depth-surface v2-files-surface"
      data-main-surface="files"
      classList={{
        "is-reading-wide": isWide() && directory.view() === "editor",
        "is-memory-graph-open": memoryGraphOpen(),
      }}
    >
      <Show when={canReturnToConversation()}>
        <div class="v2-files-nested-task-return">
          <button
            type="button"
            class="v2-surface-return-button"
            onClick={() => runAfterSurfaceLeave(returnFromFiles)}
          >
            <V2Icon name="back" />
            <span>{t(msg("Back to conversation"))}</span>
          </button>
        </div>
      </Show>
      <Switch>
        <Match
          when={
            directory.view() === "list" ||
            (directory.view() === "editor" && isWide())
          }
        >
          <div
            class="v2-files-workspace"
            classList={{
              "is-split":
                directory.view() === "editor" && !!directory.previewTarget(),
            }}
          >
            <div class="v2-files-library-pane">
              <Show
                when={memoriesSelected()}
                fallback={
                  <div class="v2-depth-scroll v2-library-scroll">
                    <V2Library
                      onOpenMemories={() => {
                        directory.showList()
                        setFilesMemoryView("list")
                      }}
                      returnToTasks={
                        <Show when={canReturnToTasks()}>
                          <FilesReturnToTasksButton onClick={returnFromFiles} />
                        </Show>
                      }
                    />
                  </div>
                }
              >
                <Show
                  when={!isDesktop()}
                  fallback={
                    <V2FilesDesktopLanding
                      canReturnToTasks={canReturnToTasks()}
                      memoriesSelected={memoriesSelected()}
                      memoryGraphOpen={memoryGraphOpen()}
                      onOpenMemoryGraph={() => setFilesMemoryView("graph")}
                      onCloseMemoryGraph={() => setFilesMemoryView("list")}
                      onReturnToTasks={returnFromFiles}
                    />
                  }
                >
                  <div class="v2-depth-scroll">
                    <V2SelectedFilesTray
                      memoriesSelected={memoriesSelected()}
                      memoryGraphOpen={memoryGraphOpen()}
                      onOpenMemoryGraph={() => setFilesMemoryView("graph")}
                      onCloseMemoryGraph={() => setFilesMemoryView("list")}
                    />
                  </div>
                </Show>
              </Show>
            </div>
          </div>
        </Match>

        <Match when={directory.view() === "create"}>
          <FilesNestedTaskReturn
            visible={canReturnToTasks()}
            onReturn={returnFromFiles}
          />
          <V2FileCreate
            busy={directory.createPending()}
            onBack={directory.showList}
            onCreate={() => void directory.createDocument()}
            onUpload={directory.openUploadPicker}
          />
        </Match>
      </Switch>
      <Show when={directory.view() === "editor" && directory.previewTarget()}>
        {(target) => (
          <aside class="v2-files-document-pane" aria-label="Selected file">
            <FilesNestedTaskReturn
              visible={canReturnToTasks() && !isWide()}
              onReturn={returnFromFiles}
            />
            <Suspense
              fallback={
                <div class="v2-directory-state" role="status">
                  Opening file…
                </div>
              }
            >
              <V2FilePreview
                focusDocument
                target={target()}
                onBack={directory.showList}
                backLabel={
                  isWide()
                    ? "Close file preview"
                    : t(msg("Back to {{folder}}"), {
                        folder: directory.categoryLabel(),
                      })
                }
                backText={directory.categoryLabel()}
                onArtifactResolved={directory.noteOpenedArtifact}
              />
            </Suspense>
          </aside>
        )}
      </Show>
    </section>
  )
}

function V2SelectedFilesTray(props: {
  desktop?: boolean
  memoriesSelected: boolean
  memoryGraphOpen: boolean
  onOpenMemoryGraph: () => void
  onCloseMemoryGraph: () => void
}) {
  const t = useT()
  const directory = useV2FilesDirectory()
  const workspaces = useWorkspaceDirectory()
  const activeGraphTitle = (): string => {
    const graph = workspaces.activeWorkspace()
    if (!graph) return t(msg("Memory"))
    if (graph.isMain) return t(msg("Main Memory"))
    return workspaceLabel(graph)
  }
  const heading = (): string =>
    props.memoriesSelected
      ? props.memoryGraphOpen
        ? activeGraphTitle()
        : t(msg("Memories"))
      : directory.categoryLabel()

  return (
    <section
      class="v2-storage-files-tray"
      classList={{
        "is-memory-graph-open": props.memoriesSelected && props.memoryGraphOpen,
      }}
      aria-label={
        props.memoriesSelected && !props.memoryGraphOpen ? heading() : undefined
      }
      aria-labelledby={
        props.memoriesSelected && !props.memoryGraphOpen
          ? undefined
          : "v2-storage-file-heading"
      }
    >
      <Show when={props.desktop || props.memoriesSelected}>
        <header
          class="v2-storage-file-heading"
          classList={{ "is-desktop": props.desktop }}
        >
          <div>
            <Show when={props.memoriesSelected && !props.memoryGraphOpen}>
              <button
                type="button"
                class="v2-memory-files-back"
                onClick={() => setFilesMemoryView("closed")}
                aria-label={t(msg("Back to Library"))}
                title={t(msg("Back to Library"))}
              >
                <V2Icon name="forward" />
              </button>
            </Show>
            <Show when={props.memoriesSelected && props.memoryGraphOpen}>
              <button
                type="button"
                class="v2-memory-files-back"
                onClick={props.onCloseMemoryGraph}
                aria-label={t(msg("Back to memories list"))}
                title={t(msg("Back to memories list"))}
              >
                <V2Icon name="forward" />
              </button>
            </Show>
            <h2 id="v2-storage-file-heading">{heading()}</h2>
          </div>
          <Show
            when={
              props.desktop && props.memoriesSelected && !props.memoryGraphOpen
            }
          >
            <V2FilesDesktopActions />
          </Show>
          <Show when={!props.desktop && !props.memoriesSelected}>
            <V2FileLayoutToggle />
          </Show>
          <Show when={!props.memoriesSelected}>
            <div class="v2-files-directory-tools">
              <div class="v2-files-search">
                <V2Icon name="search" />
                <input
                  type="search"
                  aria-label={t(msg("Search files"))}
                  placeholder={t(msg("Search files"))}
                  value={directory.query()}
                  onInput={(event) =>
                    directory.setQuery(event.currentTarget.value)
                  }
                />
                <Show when={directory.query()}>
                  <button
                    type="button"
                    aria-label={t(msg("Clear file search"))}
                    onClick={() => directory.setQuery("")}
                  >
                    <V2Icon name="close" />
                  </button>
                </Show>
              </div>
              <V2FileLibraryToolbar />
              <V2FileFilterMenu />
              <Show when={props.desktop}>
                <V2FileLayoutToggle />
                <V2FilesDesktopActions />
              </Show>
            </div>
          </Show>
        </header>
      </Show>
      <Show
        when={props.memoriesSelected}
        fallback={<V2FileDirectoryList variant="main" />}
      >
        <Show
          when={props.memoryGraphOpen}
          fallback={
            <div
              class="v2-memory-files-stack"
              role="region"
              aria-label={t(msg("Memories and subjects"))}
            >
              <V2MemoryGraphFiles onOpenGraph={props.onOpenMemoryGraph} />
              <h3>{t(msg("Subjects"))}</h3>
              <V2SubjectDirectory fileTray />
            </div>
          }
        >
          <div
            class="v2-memory-files-graph"
            role="region"
            aria-label={`${activeGraphTitle()} knowledge graph`}
          >
            <Suspense
              fallback={
                <div class="v2-memory-files-graph-loading" role="status">
                  Loading knowledge graph…
                </div>
              }
            >
              <SidebarErrorBoundary context="files_memory_map">
                <MemoryMapView v2 />
              </SidebarErrorBoundary>
            </Suspense>
          </div>
        </Show>
      </Show>
    </section>
  )
}

function V2FilesDesktopLanding(props: {
  canReturnToTasks: boolean
  memoriesSelected: boolean
  memoryGraphOpen: boolean
  onOpenMemoryGraph: () => void
  onCloseMemoryGraph: () => void
  onReturnToTasks: () => void
}) {
  const t = useT()
  return (
    <div
      class="v2-storage-overview"
      classList={{
        "is-memory-graph-open": props.memoriesSelected && props.memoryGraphOpen,
      }}
      aria-label={t(msg("Files workspace"))}
    >
      <Show when={props.canReturnToTasks}>
        <FilesReturnToTasksButton onClick={props.onReturnToTasks} />
      </Show>

      <V2SelectedFilesTray
        desktop
        memoriesSelected={props.memoriesSelected}
        memoryGraphOpen={props.memoryGraphOpen}
        onOpenMemoryGraph={props.onOpenMemoryGraph}
        onCloseMemoryGraph={props.onCloseMemoryGraph}
      />
    </div>
  )
}

/** File creation stays with the content when desktop folder navigation moves. */
export function V2FilesDesktopActions(props: { tasksSelected?: boolean }) {
  const t = useT()
  const directory = useV2FilesDirectory()
  const runAction = (action: () => void) =>
    runAfterSurfaceLeave(() => {
      if (props.tasksSelected) {
        requestFiles({ view: "list", navigation: "browse", workspaceId: null })
      }
      action()
    })
  return (
    <div class="v2-files-desktop-actions v2-storage-overview-actions">
      <button
        type="button"
        aria-label={t(msg("New file"))}
        title={t(msg("New file"))}
        onClick={() => runAction(directory.showCreate)}
      >
        <V2Icon name="plus" />
        <span>{t(msg("New file"))}</span>
      </button>
      <button
        type="button"
        aria-label={t(msg("Upload"))}
        title={t(msg("Upload"))}
        onClick={() => runAction(directory.openUploadPicker)}
      >
        <V2Icon name="send" />
        <span>{t(msg("Upload"))}</span>
      </button>
    </div>
  )
}

/** The same folder browser stays available above Files and task content. */
export function V2FilesFolderBrowser(props: {
  layout: "carousel" | "grid"
  tasksSelected?: boolean
  canReturnToTasks?: boolean
  onReturnToTasks?: () => void
}) {
  const directory = useV2FilesDirectory()
  const workspaces = useWorkspaceDirectory()
  const enterFiles = () => {
    if (props.tasksSelected) {
      requestFiles({ view: "list", navigation: "browse", workspaceId: null })
    }
  }

  return (
    <V2StorageFolders
      layout={props.layout}
      tasksSelected={props.tasksSelected}
      activeCategory={directory.category()}
      itemCount={
        directory.category() === "projects"
          ? directory.projects().length + directory.artifacts().length
          : directory.artifacts().length
      }
      pending={directory.categoryPending()}
      memoriesSelected={!props.tasksSelected && filesMemoryView() !== "closed"}
      memoriesPending={workspaces.isPending()}
      memoryGraphCount={workspaces.workspaces().length}
      folderArtifacts={directory.folderArtifacts()}
      recentAccessedAt={directory.recentAccessedAt}
      memoryPreviewLabel={
        workspaces.workspaces()[0]
          ? workspaceLabel(workspaces.workspaces()[0])
          : ""
      }
      onSelect={(category) => {
        enterFiles()
        setFilesMemoryView("closed")
        directory.selectCategory(category)
      }}
      onOpenMemories={() => {
        enterFiles()
        directory.showList()
        setFilesMemoryView("list")
      }}
      onCreate={() => {
        enterFiles()
        directory.showCreate()
      }}
      onUpload={() => {
        enterFiles()
        directory.openUploadPicker()
      }}
      canReturnToTasks={props.canReturnToTasks ?? false}
      onReturnToTasks={props.onReturnToTasks ?? returnFromFiles}
    />
  )
}

function FilesReturnToTasksButton(props: { onClick: () => void }) {
  const t = useT()
  return (
    <button
      type="button"
      class="v2-surface-return-button"
      onClick={props.onClick}
      aria-label={t(msg("Back to tasks"))}
    >
      <V2Icon name="back" />
      <span>{t(msg("Back to tasks"))}</span>
    </button>
  )
}

function FilesNestedTaskReturn(props: {
  visible: boolean
  onReturn: () => void
}) {
  return (
    <Show when={props.visible}>
      <div class="v2-files-nested-task-return">
        <FilesReturnToTasksButton onClick={props.onReturn} />
      </div>
    </Show>
  )
}

type V2StorageFolderId = V2FileCategory | "memories" | "tasks"

const V2_STORAGE_FOLDERS: ReadonlyArray<{
  id: V2StorageFolderId
  label: string
  detail: string
  icon: V2IconName
  artIcon?: V2IconName
}> = [
  {
    id: "recents",
    label: msg("Recents"),
    detail: msg("Recently opened"),
    icon: "clock",
  },
  {
    id: "memories",
    label: msg("Memories"),
    detail: msg("Memories"),
    icon: "memory-folder",
    artIcon: "memory-folder",
  },
  {
    id: "images",
    label: msg("Images"),
    detail: msg("Photos and artwork"),
    icon: "image",
  },
  {
    id: "audio",
    label: msg("Audio"),
    detail: msg("Recordings and clips"),
    icon: "mic",
  },
  {
    id: "docs",
    label: msg("Docs"),
    detail: msg("Notes and documents"),
    icon: "docs-folder",
  },
  {
    id: "projects",
    label: msg("Projects"),
    detail: msg("Apps and sites"),
    icon: "projects-folder",
  },
  {
    id: "tasks",
    label: msg("Tasks"),
    detail: msg("Agent runs"),
    icon: "code-mode",
  },
]

/** The Library's context-panel navigation: its tabs, then its folders. */
const V2_LIBRARY_SIDEBAR_TABS: ReadonlyArray<{
  id: "recents" | "favorites" | "images" | "all"
  label: string
  icon: V2IconName
}> = [
  { id: "recents", label: msg("Suggested"), icon: "clock" },
  { id: "favorites", label: msg("Favorites"), icon: "bookmark" },
  { id: "images", label: msg("Images"), icon: "image" },
  { id: "all", label: msg("All files"), icon: "grid" },
]

const V2_LIBRARY_SIDEBAR_FOLDERS: ReadonlyArray<V2StorageFolderId> = [
  "docs",
  "projects",
  "audio",
  "memories",
  "tasks",
]

export function V2FilesSidebarDirectory() {
  const t = useT()
  const directory = useV2FilesDirectory()
  const workspaces = useWorkspaceDirectory()
  const memoriesSelected = () =>
    mainSurface() === "memories" || filesMemoryView() !== "closed"
  const folders = () =>
    V2_LIBRARY_SIDEBAR_FOLDERS.map(
      (id) => V2_STORAGE_FOLDERS.find((folder) => folder.id === id)!
    )

  const isSelected = (id: V2StorageFolderId): boolean => {
    if (mainSurface() === "agent-tasks") return id === "tasks"
    if (id === "tasks") return false
    return id === "memories"
      ? memoriesSelected()
      : !memoriesSelected() && directory.category() === id
  }

  const folderCount = (
    folder: (typeof V2_STORAGE_FOLDERS)[number]
  ): string | undefined => {
    if (mainSurface() === "agent-tasks") return undefined
    if (folder.id === "memories") {
      if (workspaces.isPending()) return t(msg("Loading…"))
      const count = workspaces.workspaces().length
      return count === 1
        ? t(msg("1 graph"))
        : t(msg("{{count}} graphs"), { count })
    }

    if (folder.id === directory.category()) {
      if (directory.categoryPending()) return t(msg("Loading…"))
      const count =
        folder.id === "projects"
          ? directory.projects().length + directory.artifacts().length
          : directory.artifacts().length
      return count === 1
        ? t(msg("1 item"))
        : t(msg("{{count}} items"), { count })
    }

    return undefined
  }

  const openFolder = (id: V2StorageFolderId): void => {
    if (deferSurfaceLeave(() => openFolder(id))) return
    if (id === "tasks") {
      requestAgentTasks()
      return
    }
    requestFiles({ view: "list", navigation: "browse", workspaceId: null })
    if (id === "memories") {
      directory.showList()
      setFilesMemoryView("list")
      return
    }

    setFilesMemoryView("closed")
    directory.selectCategory(id)
  }

  const openTab = (
    id: (typeof V2_LIBRARY_SIDEBAR_TABS)[number]["id"]
  ): void => {
    if (deferSurfaceLeave(() => openTab(id))) return
    requestFiles({ view: "list", navigation: "browse", workspaceId: null })
    setFilesMemoryView("closed")
    directory.selectCategory(id)
  }
  const tabSelected = (id: string): boolean =>
    mainSurface() === "files" &&
    !memoriesSelected() &&
    directory.category() === id

  return (
    <section
      class="v2-files-sidebar-directory"
      aria-label={t(msg("Library sidebar"))}
    >
      {/* The panel is already titled Library; its views need no heading. */}
      <nav class="v2-files-sidebar-list" aria-label={t(msg("Library views"))}>
        <For each={V2_LIBRARY_SIDEBAR_TABS}>
          {(tab) => (
            <button
              type="button"
              class="v2-sidebar-nav-button v2-files-sidebar-folder"
              classList={{ "is-selected": tabSelected(tab.id) }}
              aria-current={tabSelected(tab.id) ? "page" : undefined}
              aria-pressed={tabSelected(tab.id)}
              onClick={() => openTab(tab.id)}
            >
              <V2Icon name={tab.icon} />
              <span class="v2-files-sidebar-folder-label">
                <strong>{t(tab.label)}</strong>
              </span>
            </button>
          )}
        </For>
      </nav>
      <h2 class="v2-studio-group-label">{t(msg("Folders"))}</h2>
      <nav class="v2-files-sidebar-list" aria-label={t(msg("File folders"))}>
        <For each={folders()}>
          {(folder) => (
            <button
              type="button"
              class="v2-sidebar-nav-button v2-files-sidebar-folder"
              classList={{ "is-selected": isSelected(folder.id) }}
              title={t(folder.detail)}
              aria-label={t(msg("Open {{folder}} folder"), {
                folder: t(folder.label),
              })}
              aria-current={isSelected(folder.id) ? "page" : undefined}
              aria-pressed={isSelected(folder.id)}
              onClick={() => openFolder(folder.id)}
            >
              <V2Icon name={folder.icon} />
              <span class="v2-files-sidebar-folder-label">
                <strong>{t(folder.label)}</strong>
              </span>
              <Show when={folderCount(folder)}>
                {(count) => (
                  <span class="v2-files-sidebar-folder-count">{count()}</span>
                )}
              </Show>
            </button>
          )}
        </For>
      </nav>
    </section>
  )
}

const V2_FOLDER_INITIAL_CENTER = 1
const V2_FOLDER_SWIPE_ACTIVATION_DISTANCE = 32
const V2_FOLDER_FALLBACK_STRIDE = 128
const V2_FOLDER_MAX_VELOCITY = 0.011
const V2_FOLDER_SETTLE_POSITION_EPSILON = 0.001
const V2_FOLDER_SETTLE_VELOCITY_EPSILON = 0.01

function folderOrbitStyle(distance: number): string {
  const orbit = smoothCircularOrbitPosition(distance)

  return [
    `--v2-folder-loop-x: calc(${orbit.xPercent}% + ${orbit.xPixels}px)`,
    `--v2-folder-loop-y: ${orbit.y}px`,
    `--v2-folder-loop-z: ${orbit.z}px`,
    `--v2-folder-loop-rotation: ${orbit.rotationY}deg`,
    `--v2-folder-loop-scale: ${orbit.scale}`,
    `--v2-folder-loop-opacity: ${orbit.opacity}`,
    `--v2-folder-loop-label-opacity: ${orbit.labelOpacity}`,
    `--v2-folder-loop-label-shift: ${orbit.labelShift}px`,
    `--v2-folder-loop-label-scale: ${orbit.labelScale}`,
    `--v2-folder-loop-stack: ${orbit.stackOrder}`,
  ].join(";")
}

export type V2FolderThumbnail = {
  imageURL: string
  kind: "audio" | "document" | "image" | "memory" | "project"
  meta: string
  title: string
}

function artifactTitle(artifact: AgentArtifact): string {
  return (
    artifact.title || artifact.originalFilename || artifact.path || "Untitled"
  )
}

function artifactUpdatedAt(artifact: AgentArtifact): number {
  return Date.parse(artifact.updatedAt || artifact.createdAt || "") || 0
}

function projectNameForArtifact(artifact: AgentArtifact): string {
  const projectDir = artifact.metadata?.projectDir
  if (typeof projectDir !== "string" || !projectDir.trim()) {
    return artifactTitle(artifact)
  }
  const segments = projectDir.replaceAll("\\", "/").split("/").filter(Boolean)
  return segments.at(-1) || artifactTitle(artifact)
}

export function selectV2FolderThumbnail(
  folderId: V2StorageFolderId,
  artifacts: AgentArtifact[],
  recentAccessedAt: (artifact: AgentArtifact) => number,
  memoryPreviewLabel: string,
  memoryGraphCount: number
): V2FolderThumbnail | null {
  if (folderId === "tasks") return null
  if (folderId === "memories") {
    if (!memoryPreviewLabel && memoryGraphCount === 0) return null
    return {
      imageURL: "",
      kind: "memory",
      meta: `${memoryGraphCount} ${memoryGraphCount === 1 ? "graph" : "graphs"}`,
      title: memoryPreviewLabel || "Memory",
    }
  }

  let candidates: AgentArtifact[]
  if (folderId === "recents") {
    candidates = artifacts
      .filter((artifact) => recentAccessedAt(artifact) > 0)
      .sort((left, right) => recentAccessedAt(right) - recentAccessedAt(left))
  } else if (folderId === "projects") {
    candidates = artifacts
      .filter((artifact) => {
        const projectDir = artifact.metadata?.projectDir
        return typeof projectDir === "string" && Boolean(projectDir.trim())
      })
      .sort((left, right) => artifactUpdatedAt(right) - artifactUpdatedAt(left))
  } else {
    candidates = artifacts
      .filter((artifact) => v2ArtifactMatchesCategory(artifact, folderId))
      .sort((left, right) => artifactUpdatedAt(right) - artifactUpdatedAt(left))
  }

  const artifact = candidates[0]
  if (!artifact) return null

  const imageURL = isImageArtifact(artifact)
    ? safeBrowserURL(
        artifact.previewURL || artifact.fileURL || artifact.downloadURL
      )
    : ""
  const kind =
    folderId === "projects"
      ? "project"
      : isImageArtifact(artifact)
        ? "image"
        : isAudioArtifact(artifact)
          ? "audio"
          : "document"

  return {
    imageURL,
    kind,
    meta: folderId === "projects" ? msg("Project") : v2FileKind(artifact),
    title:
      folderId === "projects"
        ? projectNameForArtifact(artifact)
        : artifactTitle(artifact),
  }
}

function V2StorageFolders(props: {
  layout: "carousel" | "grid"
  tasksSelected?: boolean
  activeCategory: V2FileCategory
  itemCount: number
  pending: boolean
  memoriesSelected: boolean
  memoriesPending: boolean
  memoryGraphCount: number
  folderArtifacts: AgentArtifact[]
  recentAccessedAt: (artifact: AgentArtifact) => number
  memoryPreviewLabel: string
  onSelect: (category: V2FileCategory) => void
  onOpenMemories: () => void
  onCreate: () => void
  onUpload?: () => void
  canReturnToTasks: boolean
  onReturnToTasks: () => void
}) {
  const t = useT()
  const isCarousel = (): boolean => props.layout === "carousel"
  const selectedFolder = (): V2StorageFolderId =>
    props.tasksSelected
      ? "tasks"
      : props.memoriesSelected
        ? "memories"
        : props.activeCategory
  let folderGrid: HTMLDivElement | undefined
  const [carouselPosition, setCarouselPosition] = createSignal(
    V2_FOLDER_INITIAL_CENTER
  )
  const [isDragging, setIsDragging] = createSignal(false)
  const [isAnimating, setIsAnimating] = createSignal(false)
  let pointerGesture:
    | {
        id: number
        axis: "pending" | "horizontal" | "vertical"
        startX: number
        startY: number
        lastX: number
        lastTime: number
        startPosition: number
        stride: number
        velocity: number
      }
    | undefined
  let animationFrame: number | undefined
  let wheelSettleTimer: number | undefined
  let suppressNextFolderClick = false

  const wrapFolderIndex = (index: number): number => {
    const count = V2_STORAGE_FOLDERS.length
    return ((index % count) + count) % count
  }

  const centeredFolder = createMemo(() =>
    wrapFolderIndex(Math.round(carouselPosition()))
  )

  const folderSlot = (index: number): number => {
    const count = V2_STORAGE_FOLDERS.length
    const forward = wrapFolderIndex(index - centeredFolder())
    return forward > count / 2 ? forward - count : forward
  }

  const folderDistance = (index: number): number => {
    const count = V2_STORAGE_FOLDERS.length
    const half = count / 2
    const distance = index - carouselPosition()
    return ((((distance + half) % count) + count) % count) - half
  }

  const folderLayer = (index: number): "front" | "rear" | "hidden" => {
    const distance = Math.abs(folderSlot(index))
    return distance <= 1 ? "front" : distance === 2 ? "rear" : "hidden"
  }

  const folderStride = (rail: HTMLElement | null): number => {
    const folder = rail?.querySelector<HTMLElement>("[data-v2-folder-index]")
    const width = folder?.getBoundingClientRect().width ?? 0
    return width > 0 ? width + 8 : V2_FOLDER_FALLBACK_STRIDE
  }

  const cancelAnimationFrameOnly = (): void => {
    if (animationFrame === undefined) return
    window.cancelAnimationFrame(animationFrame)
    animationFrame = undefined
  }

  const cancelCarouselMotion = (): void => {
    cancelAnimationFrameOnly()
    if (wheelSettleTimer !== undefined) {
      window.clearTimeout(wheelSettleTimer)
      wheelSettleTimer = undefined
    }
    setIsAnimating(false)
  }

  const prefersReducedMotion = (): boolean =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches

  const settleCarousel = (
    initialVelocity = 0,
    requestedTarget?: number
  ): void => {
    cancelAnimationFrameOnly()
    const target =
      requestedTarget ??
      projectedCarouselTarget(carouselPosition(), initialVelocity)

    if (prefersReducedMotion()) {
      setCarouselPosition(target)
      setIsAnimating(false)
      return
    }

    setIsAnimating(true)
    let position = carouselPosition()
    let velocity = initialVelocity * 1000
    let previousTime = performance.now()
    const tick = (now: number): void => {
      const elapsed = Math.max(1, Math.min(32, now - previousTime))
      previousTime = now
      const next = advanceCriticallyDampedCarousel(
        position,
        velocity,
        target,
        elapsed
      )
      position = next.position
      velocity = next.velocity
      setCarouselPosition(position)

      if (
        Math.abs(target - position) > V2_FOLDER_SETTLE_POSITION_EPSILON ||
        Math.abs(velocity) > V2_FOLDER_SETTLE_VELOCITY_EPSILON
      ) {
        animationFrame = window.requestAnimationFrame(tick)
        return
      }

      animationFrame = undefined
      setCarouselPosition(target)
      setIsAnimating(false)
    }
    animationFrame = window.requestAnimationFrame(tick)
  }

  const handlePointerDown = (event: PointerEvent): void => {
    if (
      !event.isPrimary ||
      (event.pointerType === "mouse" && event.button !== 0)
    )
      return

    const rail = event.currentTarget as HTMLElement | null
    cancelCarouselMotion()
    suppressNextFolderClick = false
    setIsDragging(false)
    pointerGesture = {
      id: event.pointerId,
      axis: "pending",
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastTime: performance.now(),
      startPosition: carouselPosition(),
      stride: folderStride(rail),
      velocity: 0,
    }
  }

  const updatePointerGesture = (event: PointerEvent): void => {
    const gesture = pointerGesture
    if (!gesture || gesture.id !== event.pointerId) return

    const totalX = event.clientX - gesture.startX
    const totalY = event.clientY - gesture.startY
    let axis = gesture.axis
    if (
      axis === "pending" &&
      Math.hypot(totalX, totalY) >= V2_FOLDER_SWIPE_ACTIVATION_DISTANCE
    ) {
      axis = Math.abs(totalX) > Math.abs(totalY) ? "horizontal" : "vertical"
    }

    const now = performance.now()
    if (axis !== "horizontal") {
      pointerGesture = {
        ...gesture,
        axis,
        lastX: event.clientX,
        lastTime: now,
      }
      return
    }

    event.preventDefault()
    if (gesture.axis !== "horizontal") {
      setIsDragging(true)
      suppressNextFolderClick = true
      const rail = event.currentTarget as HTMLElement | null
      try {
        rail?.setPointerCapture?.(event.pointerId)
      } catch {
        // Touch pointers already receive implicit capture in supporting browsers.
      }
    }

    const elapsed = Math.max(8, Math.min(40, now - gesture.lastTime))
    const instantVelocity = Math.max(
      -V2_FOLDER_MAX_VELOCITY,
      Math.min(
        V2_FOLDER_MAX_VELOCITY,
        -(event.clientX - gesture.lastX) / gesture.stride / elapsed
      )
    )
    const velocity =
      gesture.axis === "horizontal"
        ? gesture.velocity * 0.35 + instantVelocity * 0.65
        : instantVelocity

    pointerGesture = {
      ...gesture,
      axis,
      lastX: event.clientX,
      lastTime: now,
      velocity,
    }
    setCarouselPosition(gesture.startPosition - totalX / gesture.stride)
  }

  const releasePointerCapture = (
    rail: HTMLElement | null,
    pointerId: number
  ): void => {
    try {
      if (rail?.hasPointerCapture?.(pointerId)) {
        rail.releasePointerCapture(pointerId)
      }
    } catch {
      // The browser may release capture before dispatching pointercancel.
    }
  }

  const finishPointerGesture = (
    event: PointerEvent,
    includeReleasePosition: boolean
  ): void => {
    if (!pointerGesture || pointerGesture.id !== event.pointerId) return
    if (includeReleasePosition) updatePointerGesture(event)

    const gesture = pointerGesture
    pointerGesture = undefined
    setIsDragging(false)
    releasePointerCapture(
      event.currentTarget as HTMLElement | null,
      event.pointerId
    )

    if (gesture.axis !== "horizontal") return
    const velocity =
      performance.now() - gesture.lastTime > 80 ? 0 : gesture.velocity
    settleCarousel(velocity)
  }

  const handleWheel = (event: WheelEvent): void => {
    const horizontalDelta =
      Math.abs(event.deltaX) >= Math.abs(event.deltaY)
        ? event.deltaX
        : event.shiftKey
          ? event.deltaY
          : 0
    if (Math.abs(horizontalDelta) < 0.5) return

    event.preventDefault()
    cancelAnimationFrameOnly()
    if (wheelSettleTimer !== undefined) {
      window.clearTimeout(wheelSettleTimer)
    }
    setIsAnimating(true)
    setCarouselPosition(
      (position) =>
        position +
        horizontalDelta /
          folderStride(event.currentTarget as HTMLElement | null)
    )
    wheelSettleTimer = window.setTimeout(() => {
      wheelSettleTimer = undefined
      settleCarousel()
    }, 90)
  }

  const handleRailKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return

    event.preventDefault()
    cancelCarouselMotion()
    setIsDragging(false)
    pointerGesture = undefined
    setCarouselPosition(
      Math.round(carouselPosition()) + (event.key === "ArrowRight" ? 1 : -1)
    )
  }

  onCleanup(() => {
    cancelAnimationFrameOnly()
    if (wheelSettleTimer !== undefined) {
      window.clearTimeout(wheelSettleTimer)
    }
  })

  // Deep links and Back/Forward should reveal the selected folder. Rotating
  // the carousel remains a separate gesture until a folder is opened.
  createEffect(
    on(
      () => [props.layout, selectedFolder()] as const,
      ([layout, category]) => {
        if (layout !== "carousel") return
        cancelCarouselMotion()
        pointerGesture = undefined
        setIsDragging(false)
        const index = V2_STORAGE_FOLDERS.findIndex(
          (folder) => folder.id === category
        )
        setCarouselPosition(index >= 0 ? index : V2_FOLDER_INITIAL_CENTER)
      }
    )
  )

  const folderDetail = (
    folder: (typeof V2_STORAGE_FOLDERS)[number]
  ): string => {
    const active = selectedFolder() === folder.id
    if (folder.id === "tasks") return t(folder.detail)
    return folder.id === "memories"
      ? props.memoriesPending
        ? t(msg("Loading graphs"))
        : props.memoryGraphCount === 1
          ? t(msg("1 graph"))
          : t(msg("{{count}} graphs"), { count: props.memoryGraphCount })
      : active
        ? props.pending
          ? t(msg("Loading items"))
          : props.itemCount === 1
            ? t(msg("1 item"))
            : t(msg("{{count}} items"), { count: props.itemCount })
        : t(folder.detail)
  }

  const renderFolder = (
    folder: (typeof V2_STORAGE_FOLDERS)[number],
    index: number
  ) => {
    const active = () => selectedFolder() === folder.id
    const thumbnail = () =>
      selectV2FolderThumbnail(
        folder.id,
        props.folderArtifacts,
        props.recentAccessedAt,
        props.memoryPreviewLabel,
        props.memoryGraphCount
      )

    return (
      <button
        type="button"
        class={`v2-storage-folder is-${folder.id}`}
        classList={{ "is-selected": active() }}
        aria-current={active() ? "page" : undefined}
        aria-label={t(msg("Open {{folder}} folder"), {
          folder: t(folder.label),
        })}
        aria-pressed={active()}
        tabIndex={isCarousel() && folderSlot(index) !== 0 ? -1 : undefined}
        data-v2-folder-index={index}
        data-v2-folder-id={folder.id}
        data-v2-folder-slot={isCarousel() ? folderSlot(index) : undefined}
        data-v2-folder-loop-layer={
          isCarousel() ? folderLayer(index) : undefined
        }
        data-v2-folder-progress={
          isCarousel() ? folderDistance(index).toFixed(4) : undefined
        }
        style={
          isCarousel() ? folderOrbitStyle(folderDistance(index)) : undefined
        }
        onClick={(event) => {
          if (isCarousel() && suppressNextFolderClick) {
            suppressNextFolderClick = false
            event.preventDefault()
            return
          }
          if (folder.id === "tasks") requestAgentTasks()
          else if (folder.id === "memories") props.onOpenMemories()
          else props.onSelect(folder.id)
        }}
      >
        <span
          class="v2-storage-folder-portrait"
          data-v2-thumbnail-source={thumbnail() ? "data" : "empty"}
          aria-hidden="true"
        >
          <Show
            when={thumbnail()}
            fallback={
              <span class="v2-storage-folder-art">
                <V2Icon name={folder.artIcon ?? folder.icon} />
              </span>
            }
          >
            {(preview) => (
              <span
                class={`v2-storage-folder-thumbnail is-${preview().kind}`}
                data-v2-thumbnail-kind={preview().kind}
              >
                <Show
                  when={preview().imageURL}
                  fallback={
                    <>
                      <small>{t(preview().meta)}</small>
                      <strong>{preview().title}</strong>
                    </>
                  }
                >
                  {(imageURL) => <img src={imageURL()} alt="" />}
                </Show>
              </span>
            )}
          </Show>
        </span>
        <span class="v2-storage-folder-label">
          <V2Icon name={folder.icon} />
          <span>
            <strong>{t(folder.label)}</strong>
            <small>{folderDetail(folder)}</small>
          </span>
        </span>
      </button>
    )
  }

  return (
    <section class="v2-storage-folders" aria-label={t(msg("Folders"))}>
      <Show when={props.canReturnToTasks}>
        <FilesReturnToTasksButton onClick={props.onReturnToTasks} />
      </Show>
      <Show
        when={isCarousel()}
        fallback={
          <div
            ref={(element) => {
              folderGrid = element
            }}
            class="v2-storage-folder-grid"
            role="group"
            aria-label={t(msg("File folders"))}
            data-v2-folder-layout="desktop-grid"
          >
            <For each={V2_STORAGE_FOLDERS}>
              {(folder, index) => renderFolder(folder, index())}
            </For>
          </div>
        }
      >
        <div
          class="v2-storage-folder-rail is-circular"
          role="region"
          aria-label={t(msg("Folders carousel"))}
          aria-roledescription="carousel"
          aria-describedby="v2-storage-folder-instructions"
          data-v2-carousel-position={carouselPosition().toFixed(4)}
          data-v2-carousel-moving={
            isDragging() || isAnimating() ? "true" : "false"
          }
          classList={{
            "is-user-controlled": isDragging() || isAnimating(),
          }}
          tabIndex={0}
          onPointerDown={handlePointerDown}
          onPointerMove={updatePointerGesture}
          onPointerUp={(event) => finishPointerGesture(event, true)}
          onPointerCancel={(event) => finishPointerGesture(event, false)}
          onWheel={handleWheel}
          onKeyDown={handleRailKeyDown}
        >
          <For each={V2_STORAGE_FOLDERS}>
            {(folder, index) => renderFolder(folder, index())}
          </For>
        </div>
        <p id="v2-storage-folder-instructions" class="sr-only">
          Swipe left or right, or use the left and right arrow keys, to rotate
          folders through the center position.
        </p>
      </Show>
      <div class="v2-folder-carousel-controls">
        <h2>{t(msg("Browse your library"))}</h2>
        <div class="v2-folder-carousel-navigation">
          <button
            type="button"
            aria-label="Previous folder"
            onClick={() => {
              if (!isCarousel()) {
                folderGrid?.scrollBy({
                  left: -(folderGrid.clientWidth * 0.7),
                  behavior: interfaceSpatialMotionAllowed()
                    ? "smooth"
                    : "instant",
                })
                return
              }
              cancelCarouselMotion()
              settleCarousel(0, Math.round(carouselPosition()) - 1)
            }}
          >
            <V2Icon name="forward" />
          </button>
          <button
            type="button"
            aria-label="Next folder"
            onClick={() => {
              if (!isCarousel()) {
                folderGrid?.scrollBy({
                  left: folderGrid.clientWidth * 0.7,
                  behavior: interfaceSpatialMotionAllowed()
                    ? "smooth"
                    : "instant",
                })
                return
              }
              cancelCarouselMotion()
              settleCarousel(0, Math.round(carouselPosition()) + 1)
            }}
          >
            <V2Icon name="forward" />
          </button>
        </div>
        <div
          class="v2-folder-library-actions"
          classList={{ "v2-storage-overview-actions": !isCarousel() }}
        >
          <Show
            when={isCarousel()}
            fallback={
              <>
                <button type="button" onClick={props.onCreate}>
                  <V2Icon name="plus" />
                  <span>{t(msg("New file"))}</span>
                </button>
                <button
                  type="button"
                  onClick={props.onUpload ?? props.onCreate}
                >
                  <V2Icon name="send" />
                  <span>{t(msg("Upload"))}</span>
                </button>
              </>
            }
          >
            <button
              type="button"
              class="v2-file-mobile-add"
              onClick={props.onUpload ?? props.onCreate}
            >
              <V2Icon name="plus" size={18} />
              <span>{t(msg("Add files"))}</span>
            </button>
          </Show>
        </div>
      </div>
    </section>
  )
}

function V2FileCreate(props: {
  busy: boolean
  onBack: () => void
  onCreate: () => void
  onUpload: () => void
}) {
  const t = useT()
  return (
    <>
      <header class="v2-depth-header">
        <button
          type="button"
          class="v2-header-back"
          aria-label={t(msg("Back to files"))}
          onClick={props.onBack}
        >
          <V2Icon name="back" />
          <span class="v2-header-back-label">{t(msg("Files"))}</span>
        </button>
      </header>
      <div class="v2-depth-scroll">
        <div class="v2-file-actions">
          <button type="button" disabled={props.busy} onClick={props.onCreate}>
            <span>
              <V2Icon name="doc" />
            </span>
            <span class="v2-person-copy">
              <strong>{t(msg("New document"))}</strong>
              <small>{t(msg("Start with a blank editable page"))}</small>
            </span>
          </button>
          <button type="button" disabled={props.busy} onClick={props.onUpload}>
            <span>
              <V2Icon name="send" />
            </span>
            <span class="v2-person-copy">
              <strong>{t(msg("Upload from device"))}</strong>
              <small>{t(msg("Documents, images, audio, or video"))}</small>
            </span>
          </button>
          <button type="button" disabled>
            <span>
              <V2Icon name="camera" />
            </span>
            <span class="v2-person-copy">
              <strong>{t(msg("Scan document"))}</strong>
              <small>{t(msg("Unavailable in this local web build"))}</small>
            </span>
          </button>
          <button type="button" disabled>
            <span>
              <V2Icon name="folder" />
            </span>
            <span class="v2-person-copy">
              <strong>{t(msg("Import from connection"))}</strong>
              <small>
                {t(msg("Unavailable until a provider is connected"))}
              </small>
            </span>
          </button>
        </div>
      </div>
    </>
  )
}
