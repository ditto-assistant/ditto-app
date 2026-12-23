import {
  createEffect,
  createMemo,
  createSignal,
  Errored,
  For,
  lazy,
  Loading,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import AppDomainsDialog from "@/components/AppDomainsDialog"
import AppProjectMenu from "@/components/files/AppProjectMenu"
import { SidebarErrorBoundary } from "@/components/SidebarErrorBoundary"
import { SubjectDirectory } from "@/components/SubjectSurface"
import { BrandIcon, type IconName } from "@/components/shell/Brand"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import {
  FileFilterMenu,
  fileKind,
  FileLayoutToggle,
  FileLibraryToolbar,
} from "@/components/files/FileDirectoryControls"
import FileDirectoryList from "@/components/files/FileDirectoryList"
import Library from "@/components/files/Library"
import { SidebarSpaceSwitcher } from "@/components/shell/WorkspaceStrip"
import {
  clearPendingFilePreviewReturnFocusOrigin,
  type FilePreviewReturnFocusOrigin,
  peekFilePreviewReturnFocusOrigin,
  scheduleFilePreviewFocusReturn,
} from "@/components/files/filePreviewFocusReturn"
import { useFilesDirectory } from "@/components/files/FilesDirectory"
import MemoryGraphFiles from "@/components/files/MemoryGraphFiles"
import UnavailableSpaceState from "@/components/files/UnavailableSpaceState"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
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
import { libraryThumbnailURL } from "./libraryThumbnail"
import { isAudioArtifact, isImageArtifact } from "@/lib/artifactTypes"
import {
  advanceCriticallyDampedCarousel,
  projectedCarouselTarget,
  smoothCircularOrbitPosition,
} from "@/lib/circular-scroll"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { interfaceSpatialMotionAllowed } from "@/lib/interfaceMotion"
import {
  deferSurfaceLeave,
  runAfterSurfaceLeave,
} from "@/lib/surfaceLeaveGuard"
import {
  artifactMatchesCategory,
  type FileCategory,
} from "@/components/files/filesState"

import "../shell/StudioDirectories.css"
import "../shell/StudioFilesLibrary.css"

const MemoryMapView = lazy(
  () => import("@/components/memories/MemoryGraphOverview")
)
// The preview pulls in the document editor. Tasks reuses this module's folder
// browser and actions, so the preview loads only when a file is opened.
const FilePreview = lazy(() => import("@/components/files/FilePreview"))

export default function FilesSurface() {
  const t = useT()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const isWide = useMediaQuery("(min-width: 1280px)")
  const directory = useFilesDirectory()
  let surfaceRef: HTMLElement | undefined
  let documentPaneRef: HTMLElement | undefined
  let lastOpenReturnOrigin: FilePreviewReturnFocusOrigin | null = null
  let lastOpenTarget: {
    agentId: string
    artifactId: string
    projectKey: string | null
  } | null = null

  createEffect(
    () => (directory.view() === "editor" ? directory.previewTarget() : null),
    (target, previous) => {
      if (target) {
        const remembered = peekFilePreviewReturnFocusOrigin(surfaceRef)
        if (remembered) {
          lastOpenReturnOrigin = remembered
        } else if (!previous) {
          lastOpenReturnOrigin = null
        }
        lastOpenTarget = {
          agentId: target.artifact?.agentId || target.agentId,
          artifactId: target.artifact?.id || target.artifactId,
          projectKey: target.project
            ? `project:${target.project.agentId}:${target.project.projectDir}`
            : null,
        }
        documentPaneRef =
          surfaceRef?.querySelector<HTMLElement>(".files-document-pane") ??
          undefined
        return
      }
      if (previous && lastOpenTarget) {
        const closedTarget = lastOpenTarget
        const closedOrigin = lastOpenReturnOrigin
        const closedPane =
          documentPaneRef ??
          surfaceRef?.querySelector<HTMLElement>(".files-document-pane") ??
          null
        lastOpenTarget = null
        lastOpenReturnOrigin = null
        documentPaneRef = undefined
        clearPendingFilePreviewReturnFocusOrigin()
        scheduleFilePreviewFocusReturn({
          source: "surface",
          origin: closedOrigin,
          scope: surfaceRef ?? null,
          closingRoot: closedPane,
          layoutKeys: [closedTarget.projectKey],
          identities: [
            {
              agentId: closedTarget.agentId,
              artifactId: closedTarget.artifactId,
            },
          ],
        })
      }
    }
  )
  const previewBackLabel = () =>
    isWide()
      ? t(msg("Close file preview"))
      : t(msg("Back to {{folder}}"), { folder: directory.categoryLabel() })
  const memoriesSelected = () => filesMemoryView() !== "closed"
  const memoryGraphOpen = () => filesMemoryView() === "graph"
  const canReturnToTasks = () => filesReturnSurface() === "agent-tasks"

  return (
    <section
      ref={(element) => {
        surfaceRef = element
      }}
      class={[
        "depth-surface files-surface",
        {
          "is-reading-wide": isWide() && directory.view() === "editor",
          "is-memory-graph-open": memoryGraphOpen(),
        },
      ]}
      data-main-surface="files"
    >
      <Switch>
        <Match
          when={
            directory.view() === "list" ||
            (directory.view() === "editor" && isWide())
          }
        >
          <div
            class={[
              "files-workspace",
              {
                "is-split":
                  directory.view() === "editor" && !!directory.previewTarget(),
              },
            ]}
          >
            <div class="files-library-pane">
              <Show
                when={memoriesSelected()}
                fallback={
                  <div class="depth-scroll">
                    <Library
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
                    <FilesDesktopLanding
                      canReturnToTasks={canReturnToTasks()}
                      memoriesSelected={memoriesSelected()}
                      memoryGraphOpen={memoryGraphOpen()}
                      onOpenMemoryGraph={() => setFilesMemoryView("graph")}
                      onCloseMemoryGraph={() => setFilesMemoryView("list")}
                      onReturnToTasks={returnFromFiles}
                    />
                  }
                >
                  <div class="depth-scroll">
                    <SelectedFilesTray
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
          <FileCreate
            busy={directory.createPending()}
            onBack={directory.showList}
            onCreate={() => void directory.createDocument()}
            onUpload={directory.openUploadPicker}
          />
        </Match>
      </Switch>
      <Show when={directory.view() === "editor" && directory.previewTarget()}>
        {(target) => (
          <aside class="files-document-pane" aria-label="Selected file">
            <FilesNestedTaskReturn
              visible={canReturnToTasks() && !isWide()}
              onReturn={returnFromFiles}
            />
            {/* A preview chunk that fails to load (a deploy removed it, the
                network dropped) stays in this pane, with the same way back to
                the folder that the preview's own back control offers. */}
            <Errored
              fallback={
                <div class="directory-state">
                  <p role="alert">
                    <T>Couldn't open this file. Reload to try again.</T>
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => directory.showList()}
                  >
                    {previewBackLabel()}
                  </Button>
                </div>
              }
            >
              <Loading
                fallback={
                  <div class="directory-state" role="status">
                    Opening file…
                  </div>
                }
              >
                <FilePreview
                  focusDocument
                  target={target()}
                  onBack={directory.showList}
                  backLabel={previewBackLabel()}
                  backText={directory.categoryLabel()}
                  onArtifactResolved={directory.noteOpenedArtifact}
                  projectActions={
                    <Show
                      when={
                        directory.canPublishProjects() &&
                        directory.previewProject()?.projectType === "app" &&
                        directory.previewProject()
                      }
                    >
                      {(project) => (
                        <AppProjectMenu project={project()} preview />
                      )}
                    </Show>
                  }
                />
              </Loading>
            </Errored>
          </aside>
        )}
      </Show>
      <Show when={directory.appDomainsProject()}>
        {(project) => (
          <AppDomainsDialog
            open
            onClose={directory.closeAppDomains}
            projectName={project().name}
            target={project().target}
          />
        )}
      </Show>
    </section>
  )
}

function SelectedFilesTray(props: {
  desktop?: boolean
  memoriesSelected: boolean
  memoryGraphOpen: boolean
  onOpenMemoryGraph: () => void
  onCloseMemoryGraph: () => void
}) {
  const t = useT()
  const directory = useFilesDirectory()
  const workspaces = useWorkspaceDirectory()
  const activeGraph = useActiveGraphState()
  // A ?graph= link to a Space the viewer can't open (stale, removed, no
  // access) must not draw an empty memory map as if that Space existed.
  const spaceMissing = () =>
    props.memoriesSelected && activeGraph().status === "missing"
  const activeGraphTitle = (): string => {
    if (spaceMissing()) return t(msg("Unavailable Space"))
    const graph = workspaces.activeWorkspace()
    if (!graph) return t(msg("Memory"))
    if (graph.isMain) return t(msg("Personal Space"))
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
      class={[
        "storage-files-tray",
        {
          "is-memory-graph-open":
            props.memoriesSelected && props.memoryGraphOpen,
        },
      ]}
      aria-label={
        props.memoriesSelected && !props.memoryGraphOpen ? heading() : undefined
      }
      aria-labelledby={
        props.memoriesSelected && !props.memoryGraphOpen
          ? undefined
          : "storage-file-heading"
      }
    >
      <Show when={props.desktop || props.memoriesSelected}>
        <header
          class={["storage-file-heading", { "is-desktop": props.desktop }]}
        >
          <div>
            <Show when={props.memoriesSelected && !props.memoryGraphOpen}>
              <button
                type="button"
                class="memory-files-back"
                onClick={() => setFilesMemoryView("closed")}
                aria-label={t(msg("Back to Library"))}
                title={t(msg("Back to Library"))}
              >
                <BrandIcon name="forward" />
              </button>
            </Show>
            <Show when={props.memoriesSelected && props.memoryGraphOpen}>
              <button
                type="button"
                class="memory-files-back"
                onClick={props.onCloseMemoryGraph}
                aria-label={t(msg("Back to memories list"))}
                title={t(msg("Back to memories list"))}
              >
                <BrandIcon name="forward" />
              </button>
            </Show>
            {/* Focusable so a view swap can land focus here (DITTO-4178). */}
            <h2 id="storage-file-heading" tabindex="-1">
              {heading()}
            </h2>
          </div>
          <Show
            when={
              props.desktop && props.memoriesSelected && !props.memoryGraphOpen
            }
          >
            <FilesDesktopActions />
          </Show>
          <Show when={!props.desktop && !props.memoriesSelected}>
            <FileLayoutToggle />
          </Show>
          <Show when={!props.memoriesSelected}>
            <div class="files-directory-tools">
              <div class="files-search">
                <BrandIcon name="search" />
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
                    <BrandIcon name="close" />
                  </button>
                </Show>
              </div>
              <FileLibraryToolbar />
              <FileFilterMenu />
              <Show when={props.desktop}>
                <FileLayoutToggle />
                <FilesDesktopActions />
              </Show>
            </div>
          </Show>
        </header>
      </Show>
      <Show
        when={props.memoriesSelected}
        fallback={<FileDirectoryList variant="main" />}
      >
        <Show when={!spaceMissing()} fallback={<UnavailableSpaceState />}>
          <Show
            when={props.memoryGraphOpen}
            fallback={
              <div role="region" aria-label={t(msg("Memories and subjects"))}>
                <MemoryGraphFiles onOpenGraph={props.onOpenMemoryGraph} />
                <h3>{t(msg("Subjects"))}</h3>
                <SubjectDirectory fileTray />
              </div>
            }
          >
            <div
              class="memory-files-graph"
              role="region"
              aria-label={`${activeGraphTitle()} knowledge graph`}
            >
              <Loading
                fallback={<div role="status">Loading knowledge graph…</div>}
              >
                <SidebarErrorBoundary context="files_memory_map">
                  <MemoryMapView />
                </SidebarErrorBoundary>
              </Loading>
            </div>
          </Show>
        </Show>
      </Show>
    </section>
  )
}

function FilesDesktopLanding(props: {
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
      class={[
        "storage-overview",
        {
          "is-memory-graph-open":
            props.memoriesSelected && props.memoryGraphOpen,
        },
      ]}
      aria-label={t(msg("Files workspace"))}
    >
      <Show when={props.canReturnToTasks}>
        <FilesReturnToTasksButton onClick={props.onReturnToTasks} />
      </Show>

      <SelectedFilesTray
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
export function FilesDesktopActions(props: { tasksSelected?: boolean }) {
  const t = useT()
  const directory = useFilesDirectory()
  const runAction = (action: () => void) =>
    runAfterSurfaceLeave(() => {
      if (props.tasksSelected) {
        requestFiles({ view: "list", navigation: "browse", workspaceId: null })
      }
      action()
    })
  return (
    <div class="files-desktop-actions storage-overview-actions">
      <button
        type="button"
        aria-label={t(msg("New file"))}
        title={t(msg("New file"))}
        onClick={() => runAction(directory.showCreate)}
      >
        <BrandIcon name="plus" />
        <span>{t(msg("New file"))}</span>
      </button>
      <button
        type="button"
        aria-label={t(msg("Upload"))}
        title={t(msg("Upload"))}
        onClick={() => runAction(directory.openUploadPicker)}
      >
        <BrandIcon name="send" />
        <span>{t(msg("Upload"))}</span>
      </button>
    </div>
  )
}

/** The same folder browser stays available above Files and task content. */
export function FilesFolderBrowser(props: {
  layout: "carousel" | "grid"
  tasksSelected?: boolean
  canReturnToTasks?: boolean
  onReturnToTasks?: () => void
}) {
  const directory = useFilesDirectory()
  const workspaces = useWorkspaceDirectory()
  const enterFiles = () => {
    if (props.tasksSelected) {
      requestFiles({ view: "list", navigation: "browse", workspaceId: null })
    }
  }

  return (
    <StorageFolders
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
      class="surface-return-button"
      onClick={props.onClick}
      aria-label={t(msg("Back to tasks"))}
    >
      <BrandIcon name="back" />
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
      <div class="files-nested-task-return">
        <FilesReturnToTasksButton onClick={props.onReturn} />
      </div>
    </Show>
  )
}

type StorageFolderId = FileCategory | "memories" | "tasks"

const STORAGE_FOLDERS: ReadonlyArray<{
  id: StorageFolderId
  label: string
  detail: string
  icon: IconName
  artIcon?: IconName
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
const LIBRARY_SIDEBAR_TABS: ReadonlyArray<{
  id: "recents" | "favorites" | "images" | "all"
  label: string
  icon: IconName
}> = [
  { id: "recents", label: msg("Suggested"), icon: "clock" },
  { id: "favorites", label: msg("Favorites"), icon: "bookmark" },
  { id: "images", label: msg("Images"), icon: "image" },
  { id: "all", label: msg("All files"), icon: "grid" },
]

const LIBRARY_SIDEBAR_FOLDERS: ReadonlyArray<StorageFolderId> = [
  "docs",
  "projects",
  "audio",
  "memories",
  "tasks",
]

export function FilesSidebarDirectory() {
  const t = useT()
  const directory = useFilesDirectory()
  const workspaces = useWorkspaceDirectory()
  const memoriesSelected = () =>
    mainSurface() === "memories" || filesMemoryView() !== "closed"
  const folders = () =>
    LIBRARY_SIDEBAR_FOLDERS.map(
      (id) => STORAGE_FOLDERS.find((folder) => folder.id === id)!
    )

  const isSelected = (id: StorageFolderId): boolean => {
    if (mainSurface() === "agent-tasks") return id === "tasks"
    if (id === "tasks") return false
    return id === "memories"
      ? memoriesSelected()
      : !memoriesSelected() && directory.category() === id
  }

  const folderCount = (
    folder: (typeof STORAGE_FOLDERS)[number]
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

  const openFolder = (id: StorageFolderId): void => {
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

  const openTab = (id: (typeof LIBRARY_SIDEBAR_TABS)[number]["id"]): void => {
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
      class="files-sidebar-directory"
      aria-label={t(msg("Library sidebar"))}
    >
      <Show when={workspaces.workspaces().length > 1}>
        <SidebarSpaceSwitcher />
      </Show>
      <nav class="files-sidebar-list" aria-label={t(msg("Library views"))}>
        <For each={LIBRARY_SIDEBAR_TABS}>
          {(tab) => (
            <button
              type="button"
              class={[
                "sidebar-nav-button files-sidebar-folder",
                { "is-selected": tabSelected(tab.id) },
              ]}
              aria-current={tabSelected(tab.id) ? "page" : undefined}
              aria-pressed={tabSelected(tab.id) ? "true" : "false"}
              onClick={() => openTab(tab.id)}
            >
              <BrandIcon name={tab.icon} />
              <span class="files-sidebar-folder-label">
                <strong>{t(tab.label)}</strong>
              </span>
            </button>
          )}
        </For>
      </nav>
      <h2 class="studio-group-label">{t(msg("Folders"))}</h2>
      <nav class="files-sidebar-list" aria-label={t(msg("File folders"))}>
        <For each={folders()}>
          {(folder) => (
            <button
              type="button"
              class={[
                "sidebar-nav-button files-sidebar-folder",
                { "is-selected": isSelected(folder.id) },
              ]}
              title={t(folder.detail)}
              aria-label={t(msg("Open {{folder}} folder"), {
                folder: t(folder.label),
              })}
              aria-current={isSelected(folder.id) ? "page" : undefined}
              aria-pressed={isSelected(folder.id) ? "true" : "false"}
              onClick={() => openFolder(folder.id)}
            >
              <BrandIcon name={folder.icon} />
              <span class="files-sidebar-folder-label">
                <strong>{t(folder.label)}</strong>
              </span>
              <Show when={folderCount(folder)}>
                {(count) => (
                  <span class="files-sidebar-folder-count">{count()}</span>
                )}
              </Show>
            </button>
          )}
        </For>
      </nav>
    </section>
  )
}

const FOLDER_INITIAL_CENTER = 1
const FOLDER_SWIPE_ACTIVATION_DISTANCE = 32
const FOLDER_FALLBACK_STRIDE = 128
const FOLDER_MAX_VELOCITY = 0.011
const FOLDER_SETTLE_POSITION_EPSILON = 0.001
const FOLDER_SETTLE_VELOCITY_EPSILON = 0.01

function folderOrbitStyle(distance: number): string {
  const orbit = smoothCircularOrbitPosition(distance)

  return [
    `--app-folder-loop-x: calc(${orbit.xPercent}% + ${orbit.xPixels}px)`,
    `--app-folder-loop-y: ${orbit.y}px`,
    `--app-folder-loop-z: ${orbit.z}px`,
    `--app-folder-loop-rotation: ${orbit.rotationY}deg`,
    `--app-folder-loop-scale: ${orbit.scale}`,
    `--app-folder-loop-opacity: ${orbit.opacity}`,
    `--app-folder-loop-label-opacity: ${orbit.labelOpacity}`,
    `--app-folder-loop-label-shift: ${orbit.labelShift}px`,
    `--app-folder-loop-label-scale: ${orbit.labelScale}`,
    `--app-folder-loop-stack: ${orbit.stackOrder}`,
  ].join(";")
}

export type FolderThumbnail = {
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

export function selectFolderThumbnail(
  folderId: StorageFolderId,
  artifacts: AgentArtifact[],
  recentAccessedAt: (artifact: AgentArtifact) => number,
  memoryPreviewLabel: string,
  memoryGraphCount: number
): FolderThumbnail | null {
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
      .filter((artifact) => artifactMatchesCategory(artifact, folderId))
      .sort((left, right) => artifactUpdatedAt(right) - artifactUpdatedAt(left))
  }

  const artifact = candidates[0]
  if (!artifact) return null

  const imageURL = isImageArtifact(artifact)
    ? libraryThumbnailURL(artifact)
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
    meta: folderId === "projects" ? msg("Project") : fileKind(artifact),
    title:
      folderId === "projects"
        ? projectNameForArtifact(artifact)
        : artifactTitle(artifact),
  }
}

function StorageFolders(props: {
  layout: "carousel" | "grid"
  tasksSelected?: boolean
  activeCategory: FileCategory
  itemCount: number
  pending: boolean
  memoriesSelected: boolean
  memoriesPending: boolean
  memoryGraphCount: number
  folderArtifacts: AgentArtifact[]
  recentAccessedAt: (artifact: AgentArtifact) => number
  memoryPreviewLabel: string
  onSelect: (category: FileCategory) => void
  onOpenMemories: () => void
  onCreate: () => void
  onUpload?: () => void
  canReturnToTasks: boolean
  onReturnToTasks: () => void
}) {
  const t = useT()
  const isCarousel = (): boolean => props.layout === "carousel"
  const selectedFolder = (): StorageFolderId =>
    props.tasksSelected
      ? "tasks"
      : props.memoriesSelected
        ? "memories"
        : props.activeCategory
  let folderGrid: HTMLDivElement | undefined
  const [carouselPosition, setCarouselPosition] = createSignal(
    FOLDER_INITIAL_CENTER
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
    const count = STORAGE_FOLDERS.length
    return ((index % count) + count) % count
  }

  const centeredFolder = createMemo(() =>
    wrapFolderIndex(Math.round(carouselPosition()))
  )

  const folderSlot = (index: number): number => {
    const count = STORAGE_FOLDERS.length
    const forward = wrapFolderIndex(index - centeredFolder())
    return forward > count / 2 ? forward - count : forward
  }

  const folderDistance = (index: number): number => {
    const count = STORAGE_FOLDERS.length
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
    return width > 0 ? width + 8 : FOLDER_FALLBACK_STRIDE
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
    requestedTarget?: number,
    initialPosition = carouselPosition()
  ): void => {
    cancelAnimationFrameOnly()
    const target =
      requestedTarget ??
      projectedCarouselTarget(initialPosition, initialVelocity)

    if (prefersReducedMotion()) {
      setCarouselPosition(target)
      setIsAnimating(false)
      return
    }

    setIsAnimating(true)
    let position = initialPosition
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
        Math.abs(target - position) > FOLDER_SETTLE_POSITION_EPSILON ||
        Math.abs(velocity) > FOLDER_SETTLE_VELOCITY_EPSILON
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
      Math.hypot(totalX, totalY) >= FOLDER_SWIPE_ACTIVATION_DISTANCE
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
      -FOLDER_MAX_VELOCITY,
      Math.min(
        FOLDER_MAX_VELOCITY,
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
    settleCarousel(
      velocity,
      undefined,
      gesture.startPosition - (gesture.lastX - gesture.startX) / gesture.stride
    )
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
    () => [props.layout, selectedFolder()] as const,
    ([layout, category]) => {
      if (layout !== "carousel") return
      cancelCarouselMotion()
      pointerGesture = undefined
      setIsDragging(false)
      const index = STORAGE_FOLDERS.findIndex(
        (folder) => folder.id === category
      )
      setCarouselPosition(index >= 0 ? index : FOLDER_INITIAL_CENTER)
    }
  )

  const folderDetail = (folder: (typeof STORAGE_FOLDERS)[number]): string => {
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
    folder: (typeof STORAGE_FOLDERS)[number],
    index: number
  ) => {
    const active = () => selectedFolder() === folder.id
    const thumbnail = () =>
      selectFolderThumbnail(
        folder.id,
        props.folderArtifacts,
        props.recentAccessedAt,
        props.memoryPreviewLabel,
        props.memoryGraphCount
      )

    return (
      <button
        type="button"
        class={[`storage-folder is-${folder.id}`, { "is-selected": active() }]}
        aria-current={active() ? "page" : undefined}
        aria-label={t(msg("Open {{folder}} folder"), {
          folder: t(folder.label),
        })}
        aria-pressed={active() ? "true" : "false"}
        tabindex={isCarousel() && folderSlot(index) !== 0 ? -1 : undefined}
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
          class="storage-folder-portrait"
          data-v2-thumbnail-source={thumbnail() ? "data" : "empty"}
          aria-hidden="true"
        >
          <Show
            when={thumbnail()}
            fallback={
              <span class="storage-folder-art">
                <BrandIcon name={folder.artIcon ?? folder.icon} />
              </span>
            }
          >
            {(preview) => (
              <span
                class={`storage-folder-thumbnail is-${preview().kind}`}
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
        <span class="storage-folder-label">
          <BrandIcon name={folder.icon} />
          <span>
            <strong>{t(folder.label)}</strong>
            <small>{folderDetail(folder)}</small>
          </span>
        </span>
      </button>
    )
  }

  return (
    <section class="storage-folders" aria-label={t(msg("Folders"))}>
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
            class="storage-folder-grid"
            role="group"
            aria-label={t(msg("File folders"))}
            data-v2-folder-layout="desktop-grid"
          >
            <For each={STORAGE_FOLDERS}>
              {(folder, index) => renderFolder(folder, index())}
            </For>
          </div>
        }
      >
        <div
          class={[
            "storage-folder-rail is-circular",
            {
              "is-user-controlled": isDragging() || isAnimating(),
            },
          ]}
          role="region"
          aria-label={t(msg("Folders carousel"))}
          aria-roledescription="carousel"
          aria-describedby="v2-storage-folder-instructions"
          data-v2-carousel-position={carouselPosition().toFixed(4)}
          data-v2-carousel-moving={
            isDragging() || isAnimating() ? "true" : "false"
          }
          tabindex={0}
          onPointerDown={handlePointerDown}
          onPointerMove={updatePointerGesture}
          onPointerUp={(event) => finishPointerGesture(event, true)}
          onPointerCancel={(event) => finishPointerGesture(event, false)}
          onWheel={handleWheel}
          onKeyDown={handleRailKeyDown}
        >
          <For each={STORAGE_FOLDERS}>
            {(folder, index) => renderFolder(folder, index())}
          </For>
        </div>
        <p id="v2-storage-folder-instructions" class="sr-only">
          Swipe left or right, or use the left and right arrow keys, to rotate
          folders through the center position.
        </p>
      </Show>
      <div class="folder-carousel-controls">
        <h2>{t(msg("Browse your library"))}</h2>
        <div class="folder-carousel-navigation">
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
            <BrandIcon name="forward" />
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
            <BrandIcon name="forward" />
          </button>
        </div>
        <div
          class={[
            "folder-library-actions",
            { "storage-overview-actions": !isCarousel() },
          ]}
        >
          <Show
            when={isCarousel()}
            fallback={
              <>
                <button type="button" onClick={props.onCreate}>
                  <BrandIcon name="plus" />
                  <span>{t(msg("New file"))}</span>
                </button>
                <button
                  type="button"
                  onClick={props.onUpload ?? props.onCreate}
                >
                  <BrandIcon name="send" />
                  <span>{t(msg("Upload"))}</span>
                </button>
              </>
            }
          >
            <button
              type="button"
              class="file-mobile-add"
              onClick={props.onUpload ?? props.onCreate}
            >
              <BrandIcon name="plus" size={18} />
              <span>{t(msg("Add files"))}</span>
            </button>
          </Show>
        </div>
      </div>
    </section>
  )
}

function FileCreate(props: {
  busy: boolean
  onBack: () => void
  onCreate: () => void
  onUpload: () => void
}) {
  const t = useT()
  return (
    <>
      <header class="depth-header">
        <button
          type="button"
          class="header-back"
          aria-label={t(msg("Back to files"))}
          onClick={props.onBack}
        >
          <BrandIcon name="back" />
          <span class="header-back-label">{t(msg("Files"))}</span>
        </button>
      </header>
      <div class="depth-scroll">
        <div class="file-actions">
          <button type="button" disabled={props.busy} onClick={props.onCreate}>
            <span>
              <BrandIcon name="doc" />
            </span>
            <span class="person-copy">
              <strong>{t(msg("New document"))}</strong>
              <small>{t(msg("Start with a blank editable page"))}</small>
            </span>
          </button>
          <button type="button" disabled={props.busy} onClick={props.onUpload}>
            <span>
              <BrandIcon name="send" />
            </span>
            <span class="person-copy">
              <strong>{t(msg("Upload from device"))}</strong>
              <small>{t(msg("Documents, images, audio, or video"))}</small>
            </span>
          </button>
          <button type="button" disabled>
            <span>
              <BrandIcon name="camera" />
            </span>
            <span class="person-copy">
              <strong>{t(msg("Scan document"))}</strong>
              <small>{t(msg("Unavailable in this local web build"))}</small>
            </span>
          </button>
          <button type="button" disabled>
            <span>
              <BrandIcon name="folder" />
            </span>
            <span class="person-copy">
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
