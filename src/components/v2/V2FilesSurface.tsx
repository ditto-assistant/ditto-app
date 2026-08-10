import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  onMount,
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
import { V2Icon, type V2IconName } from "@/components/v2/V2Brand"
import {
  V2FileFilterMenu,
  v2FileKind,
} from "@/components/v2/V2FileDirectoryControls"
import V2FileDirectoryList from "@/components/v2/V2FileDirectoryList"
import { useV2FilesDirectory } from "@/components/v2/V2FilesDirectory"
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
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  useWorkspaceDirectory,
  workspaceLabel,
} from "@/hooks/useWorkspaceDirectory"
import {
  artifactDisplayKind,
  isAudioArtifact,
  isImageArtifact,
} from "@/lib/artifactTypes"
import { parseCsv } from "@/lib/csvUtils"
import {
  assignCircularLoopLayers,
  circularLoopPosition,
  nearestCircularCenterOffset,
  nonOvershootingSettleProgress,
  wrapCircularScrollLeft,
} from "@/lib/circular-scroll"
import {
  v2ArtifactMatchesCategory,
  type V2FileCategory,
} from "@/components/v2/v2FilesState"

export default function V2FilesSurface() {
  const isDesktop = useMediaQuery("(min-width: 960px)")
  const directory = useV2FilesDirectory()
  const surfaces = useSurfaceCoordinator()
  const workspaces = useWorkspaceDirectory()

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
                memoriesPending={workspaces.isPending()}
                memoryGraphCount={workspaces.workspaces().length}
                storageStatus={directory.storageDetail()}
                onCreate={directory.showCreate}
                onUpload={directory.openUploadPicker}
                onSelectCategory={directory.selectCategory}
                onOpenMemories={() => surfaces.openMemories("subjects")}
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
                memoriesPending={workspaces.isPending()}
                memoryGraphCount={workspaces.workspaces().length}
                folderArtifacts={directory.folderArtifacts()}
                recentAccessedAt={directory.recentAccessedAt}
                memoryPreviewLabel={
                  workspaces.workspaces()[0]
                    ? workspaceLabel(workspaces.workspaces()[0])
                    : ""
                }
                onSelect={directory.selectCategory}
                onOpenMemories={() => surfaces.openMemories("subjects")}
              />

              <V2SelectedFilesTray />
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

function V2SelectedFilesTray() {
  const directory = useV2FilesDirectory()

  return (
    <section
      class="v2-storage-files-tray"
      aria-labelledby="v2-storage-file-heading"
    >
      <header class="v2-storage-file-heading">
        <div>
          <h2 id="v2-storage-file-heading">{directory.categoryLabel()}</h2>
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
        </div>
        <div class="v2-storage-file-heading-actions">
          <V2FileFilterMenu />
          <span>{directory.sourceFilterLabel() || "All files"}</span>
        </div>
      </header>
      <V2FileDirectoryList variant="main" />
    </section>
  )
}

function V2FilesDesktopLanding(props: {
  activeCategory: V2FileCategory
  category: string
  itemCount: number
  pending: boolean
  memoriesPending: boolean
  memoryGraphCount: number
  storageStatus: string
  onCreate: () => void
  onUpload: () => void
  onSelectCategory: (category: V2FileCategory) => void
  onOpenMemories: () => void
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
        memoriesPending={props.memoriesPending}
        memoryGraphCount={props.memoryGraphCount}
        folderArtifacts={props.folderArtifacts}
        recentAccessedAt={props.recentAccessedAt}
        memoryPreviewLabel={props.memoryPreviewLabel}
        onSelect={props.onSelectCategory}
        onOpenMemories={props.onOpenMemories}
      />

      <V2SelectedFilesTray />

      <footer class="v2-storage-overview-status">
        <div class="v2-storage-overview-selection">
          <span aria-hidden="true">
            <V2Icon
              name={
                props.activeCategory === "projects"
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
            <strong>{props.category}</strong>
            <small>
              {props.pending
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
  memoriesPending: boolean
  memoryGraphCount: number
  folderArtifacts: AgentArtifact[]
  recentAccessedAt: (artifact: AgentArtifact) => number
  memoryPreviewLabel: string
  onSelect: (category: V2FileCategory) => void
  onOpenMemories: () => void
}) {
  const isDesktop = useMediaQuery("(min-width: 960px)")
  let mobileRail: HTMLDivElement | undefined
  let scrollFrame: number | undefined
  let resizeFrame: number | undefined
  let settleFrame: number | undefined
  let settleTimer: number | undefined
  let initialPositionTimer: number | undefined
  let isSettling = false
  let cycleStart = 0
  let cycleWidth = 0

  const updateFolderLoop = (): void => {
    const rail = mobileRail
    if (!rail || isDesktop()) return

    const folders = rail.querySelectorAll<HTMLElement>("[data-v2-folder-copy]")
    const first = rail.querySelector<HTMLElement>(
      '[data-v2-folder-copy="1"][data-v2-folder-index="0"]'
    )
    const second = rail.querySelector<HTMLElement>(
      '[data-v2-folder-copy="1"][data-v2-folder-index="1"]'
    )
    const stride =
      first && second
        ? second.offsetLeft - first.offsetLeft
        : first?.offsetWidth
    if (!stride || stride <= 0) return

    const viewportCenter = rail.scrollLeft + rail.clientWidth / 2
    const entries = Array.from(folders).map((folder) => {
      const folderCenter = folder.offsetLeft + folder.offsetWidth / 2
      return {
        folder,
        key: folder.dataset.v2FolderIndex ?? "",
        distance: (folderCenter - viewportCenter) / stride,
      }
    })
    const layers = assignCircularLoopLayers(
      entries,
      3,
      Math.max(0, V2_STORAGE_FOLDERS.length - 3)
    )

    entries.forEach(({ folder, distance }, index) => {
      const position = circularLoopPosition(distance, layers[index], stride)

      folder.dataset.v2FolderLoopLayer = position.layer
      folder.style.setProperty("--v2-folder-loop-x", `${position.x}px`)
      folder.style.setProperty("--v2-folder-loop-y", `${position.y}px`)
      folder.style.setProperty("--v2-folder-loop-z", `${position.z}px`)
      folder.style.setProperty(
        "--v2-folder-loop-rotation",
        `${position.rotationY}deg`
      )
      folder.style.setProperty("--v2-folder-loop-scale", `${position.scale}`)
      folder.style.setProperty(
        "--v2-folder-loop-opacity",
        `${position.opacity}`
      )
      folder.style.setProperty("--v2-folder-loop-blur", `${position.blur}px`)
      folder.style.setProperty(
        "--v2-folder-loop-stack",
        `${position.stackOrder}`
      )
    })
  }

  const measureCycle = (preservePosition: boolean): void => {
    const rail = mobileRail
    if (!rail || isDesktop()) return

    const middleStart = rail.querySelector<HTMLElement>(
      '[data-v2-folder-copy="1"][data-v2-folder-index="0"]'
    )
    const trailingStart = rail.querySelector<HTMLElement>(
      '[data-v2-folder-copy="2"][data-v2-folder-index="0"]'
    )
    if (!middleStart || !trailingStart) return

    const centerOffset = middleStart.offsetWidth / 2 - rail.clientWidth / 2
    const nextStart = middleStart.offsetLeft + centerOffset
    const nextWidth = trailingStart.offsetLeft - middleStart.offsetLeft
    if (nextWidth <= 0) return

    const progress =
      preservePosition && cycleWidth > 0
        ? (((rail.scrollLeft - cycleStart) % cycleWidth) + cycleWidth) %
          cycleWidth
        : 0
    const ratio = cycleWidth > 0 ? progress / cycleWidth : 0

    cycleStart = nextStart
    cycleWidth = nextWidth
    rail.scrollLeft = cycleStart + ratio * cycleWidth
    updateFolderLoop()
  }

  const wrapRail = (): void => {
    scrollFrame = undefined
    const rail = mobileRail
    if (!rail || isDesktop()) return

    if (!isSettling) {
      const wrapped = wrapCircularScrollLeft(
        rail.scrollLeft,
        cycleStart,
        cycleWidth
      )
      if (wrapped !== null) rail.scrollLeft = wrapped
    }
    updateFolderLoop()
  }

  const cancelFolderSettle = (): void => {
    if (settleTimer !== undefined) {
      window.clearTimeout(settleTimer)
      settleTimer = undefined
    }
    if (settleFrame !== undefined) {
      cancelAnimationFrame(settleFrame)
      settleFrame = undefined
    }
    isSettling = false
    mobileRail?.classList.remove("is-scrolling")
  }

  const settleNearestFolder = (): void => {
    const rail = mobileRail
    if (!rail || isDesktop()) return

    updateFolderLoop()
    const viewportCenter = rail.scrollLeft + rail.clientWidth / 2
    const frontFolders = Array.from(
      rail.querySelectorAll<HTMLElement>('[data-v2-folder-loop-layer="front"]')
    )
    const offset = nearestCircularCenterOffset(
      viewportCenter,
      frontFolders.map((folder) => folder.offsetLeft + folder.offsetWidth / 2)
    )

    if (offset === null || Math.abs(offset) < 0.5) {
      rail.classList.remove("is-scrolling")
      updateFolderLoop()
      return
    }

    const startLeft = rail.scrollLeft
    const targetLeft = startLeft + offset
    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches

    if (prefersReducedMotion) {
      const wrapped = wrapCircularScrollLeft(targetLeft, cycleStart, cycleWidth)
      rail.scrollLeft = wrapped ?? targetLeft
      rail.classList.remove("is-scrolling")
      updateFolderLoop()
      return
    }

    const duration = Math.min(360, 240 + Math.abs(offset) * 1.4)
    const startedAt = performance.now()
    isSettling = true

    const tick = (now: number): void => {
      const progress = Math.min(1, (now - startedAt) / duration)
      rail.scrollLeft =
        startLeft + offset * nonOvershootingSettleProgress(progress)
      updateFolderLoop()

      if (progress < 1) {
        settleFrame = requestAnimationFrame(tick)
        return
      }

      const wrapped = wrapCircularScrollLeft(targetLeft, cycleStart, cycleWidth)
      rail.scrollLeft = wrapped ?? targetLeft
      updateFolderLoop()
      settleFrame = requestAnimationFrame(() => {
        settleFrame = undefined
        isSettling = false
        rail.classList.remove("is-scrolling")
        updateFolderLoop()
      })
    }

    settleFrame = requestAnimationFrame(tick)
  }

  const handleScroll = (): void => {
    const rail = mobileRail
    rail?.classList.add("is-scrolling")
    if (!isSettling) {
      if (settleTimer !== undefined) window.clearTimeout(settleTimer)
      settleTimer = window.setTimeout(() => {
        settleTimer = undefined
        settleNearestFolder()
      }, 120)
    }

    if (scrollFrame !== undefined) return
    scrollFrame = requestAnimationFrame(wrapRail)
  }

  const handleResize = (): void => {
    if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame)
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = undefined
      measureCycle(true)
    })
  }

  createEffect(
    on(
      () => ({
        desktop: isDesktop(),
        pending: props.pending,
        memoriesPending: props.memoriesPending,
        itemCount: props.itemCount,
        memoryGraphCount: props.memoryGraphCount,
        folderArtifactCount: props.folderArtifacts.length,
      }),
      ({ desktop }) => {
        if (!desktop) handleResize()
      }
    )
  )

  const handleRailKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return

    const rail = mobileRail
    if (!rail) return

    const first = rail.querySelector<HTMLElement>(
      '[data-v2-folder-copy="1"][data-v2-folder-index="0"]'
    )
    const second = rail.querySelector<HTMLElement>(
      '[data-v2-folder-copy="1"][data-v2-folder-index="1"]'
    )
    const step =
      first && second
        ? second.offsetLeft - first.offsetLeft
        : rail.clientWidth * 0.5

    event.preventDefault()
    rail.scrollBy({
      left: event.key === "ArrowRight" ? step : -step,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    })
  }

  onMount(() => {
    handleResize()
    initialPositionTimer = window.setTimeout(() => {
      initialPositionTimer = undefined
      measureCycle(false)
    }, 160)
    window.addEventListener("resize", handleResize, { passive: true })
  })

  onCleanup(() => {
    window.removeEventListener("resize", handleResize)
    if (scrollFrame !== undefined) cancelAnimationFrame(scrollFrame)
    if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame)
    cancelFolderSettle()
    if (initialPositionTimer !== undefined)
      window.clearTimeout(initialPositionTimer)
  })

  const folderDetail = (
    folder: (typeof V2_STORAGE_FOLDERS)[number]
  ): string => {
    const active =
      folder.id !== "memories" && props.activeCategory === folder.id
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
    copy: number
  ) => {
    const active = () =>
      folder.id !== "memories" && props.activeCategory === folder.id
    const clone = copy !== 1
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
        aria-hidden={clone ? "true" : undefined}
        aria-label={clone ? undefined : `Open ${folder.label} folder`}
        aria-pressed={clone ? undefined : active()}
        tabIndex={clone ? -1 : undefined}
        data-v2-folder-copy={copy}
        data-v2-folder-index={index}
        data-v2-folder-id={folder.id}
        onMouseDown={(event) => {
          if (clone) event.preventDefault()
        }}
        onClick={() =>
          folder.id === "memories"
            ? props.onOpenMemories()
            : props.onSelect(folder.id)
        }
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
              {(folder, index) => renderFolder(folder, index(), 1)}
            </For>
          </div>
        }
      >
        <div
          ref={(element) => {
            mobileRail = element
          }}
          class="v2-storage-folder-rail is-circular"
          role="region"
          aria-label="Folders carousel"
          aria-roledescription="carousel"
          aria-describedby="v2-storage-folder-instructions"
          tabIndex={0}
          onPointerDown={cancelFolderSettle}
          onWheel={cancelFolderSettle}
          onScroll={handleScroll}
          onKeyDown={handleRailKeyDown}
        >
          <For each={[0, 1, 2]}>
            {(copy) => (
              <For each={V2_STORAGE_FOLDERS}>
                {(folder, index) => renderFolder(folder, index(), copy)}
              </For>
            )}
          </For>
        </div>
        <p id="v2-storage-folder-instructions" class="sr-only">
          Swipe continuously or use the left and right arrow keys to browse
          folders.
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
