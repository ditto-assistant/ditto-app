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
import type {
  AgentArtifact,
  AgentArtifactAttachment,
} from "@/api/agentArtifacts"
import type { ShareVisibility } from "@/api/artifactShares"
import { friendDisplayName, friendshipCounterpart } from "@/api/friends"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { SidebarErrorBoundary } from "@/components/SidebarErrorBoundary"
import { V2SubjectDirectory } from "@/components/SubjectSurface"
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import {
  V2FileFilterMenu,
  v2FileKind,
} from "@/components/v2/V2FileDirectoryControls"
import V2FileDirectoryList from "@/components/v2/V2FileDirectoryList"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
import V2MemoryGraphFiles from "@/components/v2/V2MemoryGraphFiles"
import V2ProfileMenu from "@/components/v2/V2ProfileMenu"
import V2WorkspaceStrip from "@/components/v2/V2WorkspaceStrip"
import {
  useAgentArtifactRead,
  useAgentArtifactShare,
  useGrantShareAccess,
  usePublishAgentArtifactShare,
  useRevokeShareAccess,
  useShareAccessList,
  useUnpublishAgentArtifactShare,
  useUpdateAgentArtifactContent,
} from "@/hooks/useAgentArtifacts"
import { useFriends } from "@/hooks/useFriends"
import { filesMemoryView, setFilesMemoryView } from "@/hooks/useHomeScreen"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import {
  useWorkspaceDirectory,
  workspaceLabel,
} from "@/hooks/useWorkspaceDirectory"
import {
  artifactDisplayKind,
  isAudioArtifact,
  isImageArtifact,
} from "@/lib/artifactTypes"
import {
  advanceCriticallyDampedCarousel,
  projectedCarouselTarget,
  smoothCircularOrbitPosition,
} from "@/lib/circular-scroll"
import { parseCsv } from "@/lib/csvUtils"
import {
  v2ArtifactMatchesCategory,
  type V2FileCategory,
} from "@/components/v2/v2FilesState"

const MemoryMapView = lazy(() => import("@/components/memories/MemoryMapView"))

export default function V2FilesSurface() {
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const directory = useV2FilesDirectory()
  const workspaces = useWorkspaceDirectory()
  const memoriesSelected = () => filesMemoryView() !== "closed"
  const memoryGraphOpen = () => filesMemoryView() === "graph"

  const selectFileCategory = (category: V2FileCategory): void => {
    setFilesMemoryView("closed")
    directory.selectCategory(category)
  }

  const selectMemories = (): void => {
    directory.showList()
    setFilesMemoryView("list")
  }

  return (
    <section
      class="v2-depth-surface v2-files-surface"
      data-main-surface="files"
    >
      <Switch>
        <Match when={directory.view() === "list"}>
          <Show
            when={!isDesktop()}
            fallback={
              <V2FilesDesktopLanding
                activeCategory={directory.category()}
                category={directory.categoryLabel()}
                itemCount={
                  directory.category() === "projects"
                    ? directory.projects().length
                    : directory.artifacts().length
                }
                pending={directory.categoryPending()}
                memoriesSelected={memoriesSelected()}
                memoryGraphOpen={memoryGraphOpen()}
                memoriesPending={workspaces.isPending()}
                memoryGraphCount={workspaces.workspaces().length}
                storageStatus={directory.storageDetail()}
                onCreate={directory.showCreate}
                onUpload={directory.openUploadPicker}
                onSelectCategory={selectFileCategory}
                onOpenMemories={selectMemories}
                onOpenMemoryGraph={() => setFilesMemoryView("graph")}
                onCloseMemoryGraph={() => setFilesMemoryView("list")}
                folderArtifacts={directory.folderArtifacts()}
                recentAccessedAt={directory.recentAccessedAt}
                memoryPreviewLabel={
                  workspaces.workspaces()[0]
                    ? workspaceLabel(workspaces.workspaces()[0])
                    : ""
                }
              />
            }
          >
            <header class="v2-depth-header">
              <V2ProfileMenu class="v2-file-avatar" label="Open profile menu" />
              <button
                type="button"
                class="v2-icon-action"
                onClick={directory.showCreate}
                aria-label="Add file"
              >
                <V2Icon name="doc-plus" size={24} />
              </button>
            </header>

            <div class="v2-depth-scroll">
              <Suspense
                fallback={
                  <div class="v2-workspace-skeleton" aria-hidden="true" />
                }
              >
                <V2WorkspaceStrip />
              </Suspense>

              <V2StorageFolders
                activeCategory={directory.category()}
                itemCount={
                  directory.category() === "projects"
                    ? directory.projects().length
                    : directory.artifacts().length
                }
                pending={directory.categoryPending()}
                memoriesSelected={memoriesSelected()}
                memoriesPending={workspaces.isPending()}
                memoryGraphCount={workspaces.workspaces().length}
                folderArtifacts={directory.folderArtifacts()}
                recentAccessedAt={directory.recentAccessedAt}
                memoryPreviewLabel={
                  workspaces.workspaces()[0]
                    ? workspaceLabel(workspaces.workspaces()[0])
                    : ""
                }
                onSelect={selectFileCategory}
                onOpenMemories={selectMemories}
              />

              <V2SelectedFilesTray
                memoriesSelected={memoriesSelected()}
                memoryGraphOpen={memoryGraphOpen()}
                onOpenMemoryGraph={() => setFilesMemoryView("graph")}
                onCloseMemoryGraph={() => setFilesMemoryView("list")}
              />
            </div>
          </Show>
        </Match>

        <Match when={directory.view() === "create"}>
          <V2FileCreate
            busy={directory.createPending()}
            onBack={directory.showList}
            onCreate={() => void directory.createDocument()}
            onUpload={directory.openUploadPicker}
          />
        </Match>

        <Match
          when={directory.view() === "editor" && directory.selectedArtifact()}
        >
          {(artifact) => (
            <V2FileEditor artifact={artifact()} onBack={directory.showList} />
          )}
        </Match>
      </Switch>
    </section>
  )
}

function V2SelectedFilesTray(props: {
  memoriesSelected: boolean
  memoryGraphOpen: boolean
  onOpenMemoryGraph: () => void
  onCloseMemoryGraph: () => void
}) {
  const directory = useV2FilesDirectory()
  const workspaces = useWorkspaceDirectory()
  const activeGraphTitle = (): string => {
    const graph = workspaces.activeWorkspace()
    if (!graph) return "Knowledge graph"
    if (graph.isMain) return "Your Graph"
    return workspaceLabel(graph)
  }

  return (
    <section
      class="v2-storage-files-tray"
      aria-labelledby="v2-storage-file-heading"
    >
      <header class="v2-storage-file-heading">
        <div>
          <Show when={props.memoriesSelected && props.memoryGraphOpen}>
            <button
              type="button"
              class="v2-memory-files-back"
              onClick={props.onCloseMemoryGraph}
              aria-label="Back to memories list"
              title="Back to memories list"
            >
              <V2Icon name="back" />
            </button>
          </Show>
          <h2 id="v2-storage-file-heading">
            {props.memoriesSelected
              ? props.memoryGraphOpen
                ? activeGraphTitle()
                : "Memories"
              : directory.categoryLabel()}
          </h2>
          <Show when={!props.memoriesSelected}>
            <small>
              {directory.categoryPending()
                ? "Loading"
                : `${
                    directory.category() === "projects"
                      ? directory.projects().length
                      : directory.artifacts().length
                  } ${
                    directory.category() === "projects" &&
                    directory.projects().length === 1
                      ? "project"
                      : directory.category() === "projects"
                        ? "projects"
                        : directory.artifacts().length === 1
                          ? "file"
                          : "files"
                  }`}
            </small>
          </Show>
        </div>
        <Show when={!props.memoriesSelected}>
          <div class="v2-storage-file-heading-actions">
            <V2FileFilterMenu />
            <span>{directory.sourceFilterLabel() || "All files"}</span>
          </div>
        </Show>
      </header>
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
              aria-label="Knowledge graphs and subjects"
            >
              <h3>Knowledge graphs</h3>
              <V2MemoryGraphFiles onOpenGraph={props.onOpenMemoryGraph} />
              <h3>Subjects</h3>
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
  activeCategory: V2FileCategory
  category: string
  itemCount: number
  pending: boolean
  memoriesSelected: boolean
  memoryGraphOpen: boolean
  memoriesPending: boolean
  memoryGraphCount: number
  storageStatus: string
  onCreate: () => void
  onUpload: () => void
  onSelectCategory: (category: V2FileCategory) => void
  onOpenMemories: () => void
  onOpenMemoryGraph: () => void
  onCloseMemoryGraph: () => void
  folderArtifacts: AgentArtifact[]
  recentAccessedAt: (artifact: AgentArtifact) => number
  memoryPreviewLabel: string
}) {
  return (
    <div class="v2-storage-overview" aria-label="Files workspace">
      <header class="v2-storage-overview-header">
        <div>
          <p>Files</p>
          <h1>Files and folders</h1>
          <span>
            Keep projects, documents, images, and audio close to the work they
            belong to.
          </span>
        </div>
        <div class="v2-storage-overview-actions">
          <button type="button" onClick={props.onCreate}>
            <V2Icon name="doc-plus" />
            <span>Create</span>
          </button>
          <button type="button" onClick={props.onUpload}>
            <V2Icon name="send" />
            <span>Upload</span>
          </button>
        </div>
      </header>

      <V2StorageFolders
        activeCategory={props.activeCategory}
        itemCount={props.itemCount}
        pending={props.pending}
        memoriesSelected={props.memoriesSelected}
        memoriesPending={props.memoriesPending}
        memoryGraphCount={props.memoryGraphCount}
        folderArtifacts={props.folderArtifacts}
        recentAccessedAt={props.recentAccessedAt}
        memoryPreviewLabel={props.memoryPreviewLabel}
        onSelect={props.onSelectCategory}
        onOpenMemories={props.onOpenMemories}
      />

      <V2SelectedFilesTray
        memoriesSelected={props.memoriesSelected}
        memoryGraphOpen={props.memoryGraphOpen}
        onOpenMemoryGraph={props.onOpenMemoryGraph}
        onCloseMemoryGraph={props.onCloseMemoryGraph}
      />

      <footer class="v2-storage-overview-status">
        <div class="v2-storage-overview-selection">
          <span aria-hidden="true">
            <V2Icon
              name={
                props.memoriesSelected
                  ? "graph"
                  : props.activeCategory === "projects"
                    ? "folder"
                    : props.activeCategory === "recents"
                      ? "clock"
                      : props.activeCategory === "images"
                        ? "image"
                        : props.activeCategory === "audio"
                          ? "mic"
                          : "doc"
              }
            />
          </span>
          <span>
            <strong>
              {props.memoriesSelected ? "Memories" : props.category}
            </strong>
            <small>
              {props.memoriesSelected
                ? `${props.memoryGraphCount} ${
                    props.memoryGraphCount === 1 ? "graph" : "graphs"
                  }`
                : props.pending
                  ? "Loading files"
                  : `${props.itemCount} ${props.itemCount === 1 ? "item" : "items"}`}
            </small>
          </span>
        </div>
        {/* Only rendered once a BYOK DittoStorage exists and has something
            worth saying. An unconfigured provider stays silent. */}
        <Show when={props.storageStatus}>
          <div class="v2-storage-overview-connection">
            <span aria-hidden="true" />
            <span>
              <strong>{props.storageStatus}</strong>
              <small>DittoStorage</small>
            </span>
          </div>
        </Show>
        <p>Select a folder to change the files shown above.</p>
      </footer>
    </div>
  )
}

type V2StorageFolderId = V2FileCategory | "memories"

const V2_STORAGE_FOLDERS: ReadonlyArray<{
  id: V2StorageFolderId
  label: string
  detail: string
  icon: V2IconName
  artIcon?: V2IconName
}> = [
  {
    id: "recents",
    label: "Recents",
    detail: "Recently opened",
    icon: "clock",
  },
  {
    id: "memories",
    label: "Memories",
    detail: "Knowledge graphs",
    icon: "folder",
    artIcon: "graph",
  },
  {
    id: "images",
    label: "Images",
    detail: "Photos and artwork",
    icon: "image",
  },
  {
    id: "audio",
    label: "Audio",
    detail: "Recordings and clips",
    icon: "mic",
  },
  { id: "docs", label: "Docs", detail: "Notes and documents", icon: "doc" },
  {
    id: "projects",
    label: "Projects",
    detail: "Apps and sites",
    icon: "folder",
  },
]

const V2_FOLDER_INITIAL_CENTER = 1
const V2_FOLDER_DRAG_SLOP = 6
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
    meta: folderId === "projects" ? "Project" : v2FileKind(artifact),
    title:
      folderId === "projects"
        ? projectNameForArtifact(artifact)
        : artifactTitle(artifact),
  }
}

function V2StorageFolders(props: {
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
}) {
  const isDesktop = useMediaQuery("(min-width: 960px)")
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
  let lastSwipeAt = Number.NEGATIVE_INFINITY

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

  const settleCarousel = (initialVelocity = 0): void => {
    cancelAnimationFrameOnly()
    const target = projectedCarouselTarget(carouselPosition(), initialVelocity)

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

    cancelCarouselMotion()
    setIsDragging(false)
    const rail = event.currentTarget as HTMLElement | null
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

    try {
      rail?.setPointerCapture?.(event.pointerId)
    } catch {
      // Touch pointers already receive implicit capture in supporting browsers.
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
      Math.hypot(totalX, totalY) >= V2_FOLDER_DRAG_SLOP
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
      lastSwipeAt = now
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
    lastSwipeAt = performance.now()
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

  const folderDetail = (
    folder: (typeof V2_STORAGE_FOLDERS)[number]
  ): string => {
    const active =
      folder.id === "memories"
        ? props.memoriesSelected
        : !props.memoriesSelected && props.activeCategory === folder.id
    return folder.id === "memories"
      ? props.memoriesPending
        ? "Loading graphs"
        : `${props.memoryGraphCount} ${
            props.memoryGraphCount === 1 ? "graph" : "graphs"
          }`
      : active
        ? props.pending
          ? "Loading items"
          : `${props.itemCount} ${props.itemCount === 1 ? "item" : "items"}`
        : folder.detail
  }

  const renderFolder = (
    folder: (typeof V2_STORAGE_FOLDERS)[number],
    index: number,
    mobile = false
  ) => {
    const active = () =>
      folder.id === "memories"
        ? props.memoriesSelected
        : !props.memoriesSelected && props.activeCategory === folder.id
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
        aria-current={mobile && folderSlot(index) === 0 ? "true" : undefined}
        aria-label={`Open ${folder.label} folder`}
        aria-pressed={active()}
        tabIndex={mobile && folderSlot(index) !== 0 ? -1 : undefined}
        data-v2-folder-index={index}
        data-v2-folder-id={folder.id}
        data-v2-folder-slot={mobile ? folderSlot(index) : undefined}
        data-v2-folder-loop-layer={mobile ? folderLayer(index) : undefined}
        data-v2-folder-progress={
          mobile ? folderDistance(index).toFixed(4) : undefined
        }
        style={mobile ? folderOrbitStyle(folderDistance(index)) : undefined}
        onClick={(event) => {
          if (performance.now() - lastSwipeAt < 250) {
            event.preventDefault()
            return
          }
          if (folder.id === "memories") props.onOpenMemories()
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
                      <small>{preview().meta}</small>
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
            <strong>{folder.label}</strong>
            <small>{folderDetail(folder)}</small>
          </span>
        </span>
      </button>
    )
  }

  return (
    <section class="v2-storage-folders" aria-labelledby="v2-storage-folders">
      <header>
        <h2 id="v2-storage-folders">Folders</h2>
        <small>
          <span class="v2-storage-folders-mobile-hint">Swipe to browse</span>
          <span class="v2-storage-folders-desktop-hint">
            Choose a collection
          </span>
        </small>
      </header>
      <Show
        when={!isDesktop()}
        fallback={
          <div class="v2-storage-folder-rail">
            <For each={V2_STORAGE_FOLDERS}>
              {(folder, index) => renderFolder(folder, index())}
            </For>
          </div>
        }
      >
        <div
          class="v2-storage-folder-rail is-circular"
          role="region"
          aria-label="Folders carousel"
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
            {(folder, index) => renderFolder(folder, index(), true)}
          </For>
        </div>
        <p id="v2-storage-folder-instructions" class="sr-only">
          Swipe left or right, or use the left and right arrow keys, to rotate
          folders through the center position.
        </p>
      </Show>
    </section>
  )
}

function V2FileCreate(props: {
  busy: boolean
  onBack: () => void
  onCreate: () => void
  onUpload: () => void
}) {
  return (
    <>
      <header class="v2-depth-header">
        <button
          type="button"
          class="v2-header-back"
          aria-label="Back to files"
          onClick={props.onBack}
        >
          <V2Icon name="back" />
          <span class="v2-header-back-label">Files</span>
        </button>
      </header>
      <div class="v2-depth-scroll">
        <div class="v2-file-actions">
          <button type="button" disabled={props.busy} onClick={props.onCreate}>
            <span>
              <V2Icon name="doc" />
            </span>
            <span class="v2-person-copy">
              <strong>New document</strong>
              <small>Start with a blank editable page</small>
            </span>
          </button>
          <button type="button" disabled={props.busy} onClick={props.onUpload}>
            <span>
              <V2Icon name="send" />
            </span>
            <span class="v2-person-copy">
              <strong>Upload from device</strong>
              <small>Documents, images, audio, or video</small>
            </span>
          </button>
          <button type="button" disabled>
            <span>
              <V2Icon name="camera" />
            </span>
            <span class="v2-person-copy">
              <strong>Scan document</strong>
              <small>Unavailable in this local web build</small>
            </span>
          </button>
          <button type="button" disabled>
            <span>
              <V2Icon name="folder" />
            </span>
            <span class="v2-person-copy">
              <strong>Import from connection</strong>
              <small>Unavailable until a provider is connected</small>
            </span>
          </button>
        </div>
      </div>
    </>
  )
}

function V2FileEditor(props: { artifact: AgentArtifact; onBack: () => void }) {
  const [draft, setDraft] = createSignal(props.artifact.content || "")
  const [viewMode, setViewMode] = createSignal<"preview" | "source">("preview")
  const [shareOpen, setShareOpen] = createSignal(false)
  const readQuery = useAgentArtifactRead(
    () => props.artifact.agentId,
    () => props.artifact.id,
    () => true
  )
  const updateArtifact = useUpdateAgentArtifactContent()
  const detail = createMemo(() =>
    readQuery.isPending || readQuery.isLoading ? undefined : readQuery.data
  )
  const artifact = createMemo(() => detail()?.artifact ?? props.artifact)
  const attachment = createMemo<AgentArtifactAttachment | undefined>(
    () => detail()?.attachment
  )
  const displayKind = createMemo(() => {
    const detected = artifactDisplayKind(artifact(), {
      content: draft(),
      attachment: attachment(),
    })
    if (
      detected === "unknown" &&
      ["md", "markdown"].includes(artifact().fileType.toLowerCase())
    ) {
      return "markdown"
    }
    return detected
  })
  const isPlainText = createMemo(
    () =>
      displayKind() === "unknown" &&
      (artifact().contentType.startsWith("text/") ||
        ["css", "js", "json", "jsonl", "ts", "txt"].includes(
          artifact().fileType.toLowerCase()
        ))
  )
  const canShowSource = createMemo(
    () => ["html", "markdown", "csv"].includes(displayKind()) || isPlainText()
  )

  createEffect(() => {
    const content = detail()?.content
    if (content !== undefined) setDraft(content)
  })
  createEffect(
    on(
      () => props.artifact.id,
      () => setViewMode("preview")
    )
  )

  const save = (): void => {
    const current = detail()
    if (!current) return
    updateArtifact.mutate({
      agentId: artifact().agentId,
      artifactId: artifact().id,
      content: draft(),
      baseRevision: current.revision,
    })
  }

  return (
    <>
      <header class="v2-depth-header v2-editor-header">
        <button
          type="button"
          class="v2-header-back"
          aria-label="Back to files"
          onClick={props.onBack}
        >
          <V2Icon name="back" />
          <span class="v2-header-back-label">Files</span>
        </button>
        <button
          type="button"
          class="v2-text-action"
          onClick={() => setShareOpen(true)}
        >
          Share
        </button>
      </header>

      <Show when={canShowSource()}>
        <div class="v2-editor-tools" aria-label="File view">
          <button
            type="button"
            classList={{ "is-active": viewMode() === "preview" }}
            aria-pressed={viewMode() === "preview"}
            onClick={() => setViewMode("preview")}
          >
            Preview
          </button>
          <button
            type="button"
            classList={{ "is-active": viewMode() === "source" }}
            aria-pressed={viewMode() === "source"}
            onClick={() => setViewMode("source")}
          >
            Source
          </button>
        </div>
      </Show>

      <div class="v2-editor-canvas">
        <Switch>
          <Match when={readQuery.isPending || readQuery.isLoading}>
            <div class="v2-directory-state" role="status">
              Opening file…
            </div>
          </Match>
          <Match when={readQuery.isError}>
            <div class="v2-directory-state is-error">
              This file could not be opened.
            </div>
          </Match>
          <Match when={viewMode() === "source" && canShowSource()}>
            <textarea
              value={draft()}
              onInput={(event) => setDraft(event.currentTarget.value)}
              readOnly={!artifact().editable}
              aria-label={`Edit ${artifact().title || "file"}`}
            />
          </Match>
          <Match when={viewMode() === "preview" || !canShowSource()}>
            <V2ArtifactPreview
              artifact={artifact()}
              attachment={attachment()}
              content={draft()}
              displayKind={displayKind()}
              plainText={isPlainText()}
            />
          </Match>
        </Switch>
      </div>

      <footer class="v2-editor-footer">
        <span>
          {updateArtifact.isPending
            ? "Saving…"
            : viewMode() === "source"
              ? artifact().editable
                ? "Editable source"
                : "Read-only source"
              : `${displayKind().toUpperCase()} preview`}
        </span>
        <Show
          when={
            artifact().editable && canShowSource() && viewMode() === "source"
          }
        >
          <button
            type="button"
            disabled={updateArtifact.isPending}
            onClick={save}
          >
            Save
          </button>
        </Show>
      </footer>

      <Show when={shareOpen()}>
        <V2FileShare
          artifact={artifact()}
          onClose={() => setShareOpen(false)}
        />
      </Show>
    </>
  )
}

function extractHtmlDocument(content: string): string {
  const match = /^```html?\s*\r?\n([\s\S]*?)\r?\n?```$/i.exec(content.trim())
  return match?.[1] ?? content
}

function safeBrowserURL(value: string | undefined): string {
  if (!value) return ""
  try {
    const url = new URL(value, window.location.href)
    return ["http:", "https:", "blob:"].includes(url.protocol) ? url.href : ""
  } catch {
    return ""
  }
}

function artifactOpenURL(
  artifact: AgentArtifact,
  attachment?: AgentArtifactAttachment
): string {
  return safeBrowserURL(
    artifact.previewURL ||
      attachment?.previewURL ||
      artifact.fileURL ||
      attachment?.fileURL ||
      artifact.downloadURL ||
      attachment?.url
  )
}

function V2ArtifactPreview(props: {
  artifact: AgentArtifact
  attachment?: AgentArtifactAttachment
  content: string
  displayKind: ReturnType<typeof artifactDisplayKind> | "markdown"
  plainText: boolean
}) {
  const openURL = () => artifactOpenURL(props.artifact, props.attachment)
  const storedHtml = () =>
    props.displayKind === "html" && props.content.trim()
      ? extractHtmlDocument(props.content)
      : ""
  const serviceURL = () => {
    const raw = props.artifact.metadata?.serviceUrl
    const legacy = props.artifact.metadata?.serviceURL
    return safeBrowserURL(
      typeof raw === "string"
        ? raw
        : typeof legacy === "string"
          ? legacy
          : undefined
    )
  }
  const csvRows = createMemo(() =>
    props.displayKind === "csv" ? parseCsv(props.content) : []
  )

  return (
    <Switch
      fallback={
        <div class="v2-binary-file">
          <span class="v2-file-kind">{v2FileKind(props.artifact)}</span>
          <strong>
            {props.artifact.title || props.artifact.originalFilename}
          </strong>
          <small>
            {openURL()
              ? props.artifact.contentType || "File"
              : "No browser preview is available for this file."}
          </small>
          <Show when={openURL()}>
            {(url) => (
              <a href={url()} target="_blank" rel="noreferrer">
                Open file
              </a>
            )}
          </Show>
        </div>
      }
    >
      <Match when={props.displayKind === "html" && !!storedHtml()}>
        <iframe
          class="v2-html-preview"
          title={props.artifact.title || "HTML preview"}
          sandbox="allow-forms allow-modals allow-popups allow-scripts"
          srcdoc={storedHtml()}
        />
      </Match>
      <Match
        when={
          props.displayKind === "html" &&
          !storedHtml() &&
          (serviceURL() || openURL())
        }
      >
        {(url) => (
          <iframe
            class="v2-html-preview"
            title={props.artifact.title || "HTML preview"}
            sandbox="allow-forms allow-modals allow-popups allow-same-origin allow-scripts"
            src={url()}
          />
        )}
      </Match>
      <Match when={props.displayKind === "markdown"}>
        <article class="v2-document-preview">
          <MarkdownRenderer>{props.content}</MarkdownRenderer>
        </article>
      </Match>
      <Match when={props.displayKind === "csv"}>
        <div class="v2-csv-preview">
          <table>
            <tbody>
              <For each={csvRows()}>
                {(row) => (
                  <tr>
                    <For each={row}>{(cell) => <td>{cell}</td>}</For>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </Match>
      <Match when={props.displayKind === "image" && !!openURL()}>
        <div class="v2-media-preview">
          <img src={openURL()} alt={props.artifact.title || "File preview"} />
        </div>
      </Match>
      <Match when={props.displayKind === "audio" && !!openURL()}>
        <div class="v2-audio-preview">
          <V2Icon name="audio" />
          <strong>
            {props.artifact.title || props.artifact.originalFilename}
          </strong>
          <audio controls preload="metadata" src={openURL()} />
        </div>
      </Match>
      <Match when={props.displayKind === "pdf" && !!openURL()}>
        <iframe
          class="v2-document-frame"
          title={props.artifact.title || "PDF preview"}
          src={openURL()}
        />
      </Match>
      <Match when={props.plainText}>
        <pre class="v2-plain-text-preview">{props.content}</pre>
      </Match>
    </Switch>
  )
}

function V2FileShare(props: { artifact: AgentArtifact; onClose: () => void }) {
  const [specificOpen, setSpecificOpen] = createSignal(false)
  const [specificShareId, setSpecificShareId] = createSignal("")
  const shareQuery = useAgentArtifactShare(
    () => props.artifact.agentId,
    () => props.artifact.id
  )
  const publish = usePublishAgentArtifactShare()
  const unpublish = useUnpublishAgentArtifactShare()
  const share = createMemo(() =>
    shareQuery.isPending || shareQuery.isLoading ? undefined : shareQuery.data
  )
  const currentVisibility = createMemo(() =>
    !share()?.published ? "private" : share()?.visibility || "public"
  )

  const setVisibility = async (
    visibility: "private" | ShareVisibility
  ): Promise<void> => {
    const input = {
      agentId: props.artifact.agentId,
      artifactId: props.artifact.id,
    }
    if (visibility === "private") {
      if (share()?.published) unpublish.mutate(input)
      return
    }
    if (visibility === "shared") {
      const result = await publish.mutateAsync({ ...input, visibility })
      if (result.shareId) {
        setSpecificShareId(result.shareId)
        setSpecificOpen(true)
      }
      return
    }
    publish.mutate({ ...input, visibility })
  }

  return (
    <Show
      when={!specificOpen()}
      fallback={
        <V2SpecificFriendsShare
          shareId={specificShareId() || share()?.shareId || ""}
          onBack={() => setSpecificOpen(false)}
          onClose={props.onClose}
        />
      }
    >
      <div
        class="v2-sheet-overlay"
        role="dialog"
        aria-modal="true"
        aria-label="Share file"
      >
        <button
          type="button"
          class="v2-sheet-scrim"
          onClick={props.onClose}
          aria-label="Close share settings"
        />
        <section class="v2-share-sheet">
          <header>
            <strong>Share</strong>
            <button type="button" onClick={props.onClose}>
              Done
            </button>
          </header>
          <p>General access</p>
          <div class="v2-share-options">
            <For
              each={[
                {
                  id: "private" as const,
                  label: "Private",
                  detail: "Only you",
                },
                {
                  id: "shared" as const,
                  label: "Specific people",
                  detail: "Choose Ditto friends",
                },
                {
                  id: "friends" as const,
                  label: "Friends",
                  detail: "Your Ditto friends",
                },
                {
                  id: "public" as const,
                  label: "Public",
                  detail: "Anyone with the link",
                },
              ]}
            >
              {(option) => (
                <button
                  type="button"
                  aria-pressed={currentVisibility() === option.id}
                  classList={{
                    "is-active": currentVisibility() === option.id,
                  }}
                  disabled={
                    shareQuery.isPending ||
                    shareQuery.isLoading ||
                    publish.isPending ||
                    unpublish.isPending
                  }
                  onClick={() => void setVisibility(option.id)}
                >
                  <span class="v2-person-copy">
                    <strong>{option.label}</strong>
                    <small>{option.detail}</small>
                  </span>
                  <Show when={currentVisibility() === option.id}>
                    <V2Icon name="check" />
                  </Show>
                </button>
              )}
            </For>
          </div>
          <Show when={share()?.publicUrl}>
            {(url) => (
              <a
                class="v2-share-link"
                href={url()}
                target="_blank"
                rel="noreferrer"
              >
                Open share link
              </a>
            )}
          </Show>
        </section>
      </div>
    </Show>
  )
}

function V2SpecificFriendsShare(props: {
  shareId: string
  onBack: () => void
  onClose: () => void
}) {
  const friendsQuery = useFriends()
  const grantsQuery = useShareAccessList(
    () => props.shareId,
    () => !!props.shareId
  )
  const grantAccess = useGrantShareAccess()
  const revokeAccess = useRevokeShareAccess()

  const friends = createMemo(() =>
    friendsQuery.isPending || friendsQuery.isLoading
      ? []
      : (friendsQuery.data ?? [])
  )
  const grants = createMemo(() =>
    grantsQuery.isPending || grantsQuery.isLoading
      ? []
      : (grantsQuery.data ?? [])
  )
  const grantForUid = (uid: string) =>
    grants().find((grant) => grant.granted_to_user_id === uid)
  const busy = () => grantAccess.isPending || revokeAccess.isPending

  const toggleFriend = (uid: string, username: string): void => {
    const grant = grantForUid(uid)
    if (grant) {
      revokeAccess.mutate({ shareId: props.shareId, accessId: grant.id })
      return
    }
    grantAccess.mutate({ shareId: props.shareId, username })
  }

  return (
    <div
      class="v2-sheet-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Share with specific friends"
    >
      <button
        type="button"
        class="v2-sheet-scrim"
        onClick={props.onClose}
        aria-label="Close specific friend sharing"
      />
      <section class="v2-share-sheet">
        <header>
          <button type="button" onClick={props.onBack}>
            Back
          </button>
          <strong>Specific people</strong>
          <button type="button" onClick={props.onClose}>
            Done
          </button>
        </header>
        <p>Only the friends you select can open this file.</p>
        <div class="v2-share-options" aria-label="Ditto friends">
          <Switch>
            <Match
              when={
                friendsQuery.isPending ||
                friendsQuery.isLoading ||
                grantsQuery.isPending ||
                grantsQuery.isLoading
              }
            >
              <div class="v2-directory-state" role="status">
                Loading friends…
              </div>
            </Match>
            <Match when={friends().length === 0}>
              <div class="v2-directory-state">
                Add friends in Ditto before sharing with specific people.
              </div>
            </Match>
            <Match when={friends().length > 0}>
              <For each={friends()}>
                {(friendship) => {
                  const counterpart = () => friendshipCounterpart(friendship)
                  return (
                    <Show when={counterpart()}>
                      {(friend) => (
                        <label class="v2-share-person">
                          <span class="v2-person-copy">
                            <strong>{friendDisplayName(friend())}</strong>
                            <small>
                              {friend().username
                                ? `@${friend().username}`
                                : "Username required to share"}
                            </small>
                          </span>
                          <input
                            type="checkbox"
                            checked={!!grantForUid(friend().uid)}
                            disabled={busy() || !friend().username}
                            onChange={() =>
                              toggleFriend(
                                friend().uid,
                                friend().username ?? ""
                              )
                            }
                          />
                        </label>
                      )}
                    </Show>
                  )
                }}
              </For>
            </Match>
          </Switch>
        </div>
      </section>
    </div>
  )
}
