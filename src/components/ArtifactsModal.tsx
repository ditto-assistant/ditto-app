import {
  AlertCircle,
  BookmarkCheck,
  Briefcase,
  Check,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  File,
  FileImage,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  GripHorizontal,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  SplitSquareHorizontal,
  Trash2,
  X,
} from "lucide-solid"
import {
  type Component,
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
import { toast } from "sonner-solid"
import type { AgentArtifact } from "@/api/agentArtifacts"
import type { BookmarkedPair } from "@/api/bookmarks"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import Modal from "@/components/modals/Modal"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  useAgentArtifactRead,
  useAgentArtifacts,
  useCreateAgentArtifact,
  useDeleteAgentArtifact,
  useRenameAgentArtifact,
  useUpdateAgentArtifactContent,
} from "@/hooks/useAgentArtifacts"
import {
  useBookmarks,
  useCollections,
  useDeleteBookmark,
  useMoveBookmark,
} from "@/hooks/useBookmarks"
import {
  clearArtifactViewerRequest,
  requestArtifactWorkspaceMode,
  selectedArtifactViewerId,
  selectedArtifactWorkspaceMode,
} from "@/hooks/useArtifactViewer"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads } from "@/hooks/useThreads"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

type ArtifactFilter =
  | "all"
  | "markdown"
  | "attachment"
  | "image_generation"
  | "bookmark"
type ViewMode = "preview" | "edit"
type SavedItem =
  | { kind: "artifact"; id: string; artifact: AgentArtifact; timestamp: number }
  | {
      kind: "bookmark"
      id: string
      bookmark: BookmarkedPair
      timestamp: number
    }

const MarkdownMonacoEditor = lazy(
  () => import("@/components/MarkdownMonacoEditor")
)

const filterOptions: Array<{ id: ArtifactFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "markdown", label: "Docs" },
  { id: "attachment", label: "Attachments" },
  { id: "image_generation", label: "Images" },
  { id: "bookmark", label: "Bookmarks" },
]

const formatTimestamp = (value: string | Date) => {
  if (!value) return "Unknown"
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return "Unknown"
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date)
}

const timestampValue = (value: string | Date) => {
  const date = value instanceof Date ? value : new Date(value)
  const timestamp = date.getTime()
  return Number.isNaN(timestamp) ? 0 : timestamp
}

const scheduleIdleTask = (callback: () => void) => {
  if (typeof window === "undefined") return () => {}

  const idleWindow = window as typeof window & {
    requestIdleCallback?: (
      callback: () => void,
      options?: { timeout: number }
    ) => number
    cancelIdleCallback?: (handle: number) => void
  }

  if (idleWindow.requestIdleCallback) {
    const handle = idleWindow.requestIdleCallback(() => callback(), {
      timeout: 2000,
    })
    return () => idleWindow.cancelIdleCallback?.(handle)
  }

  const handle = window.setTimeout(callback, 0)
  return () => window.clearTimeout(handle)
}

const draftSignatureFor = (
  id: string,
  title: string,
  path: string,
  content: string
) =>
  JSON.stringify({
    id,
    title: title.trim(),
    path: path.trim(),
    content,
  })

const getArtifactIcon = (artifact: AgentArtifact) => {
  if (artifact.artifactType === "image_generation") return FileImage
  if (artifact.fileType === "markdown") return FileText
  return File
}

const getArtifactKindLabel = (artifact: AgentArtifact) => {
  if (artifact.artifactType === "image_generation") return "Image"
  if (artifact.artifactType === "attachment") {
    return artifact.fileType === "markdown"
      ? "Markdown attachment"
      : "Attachment"
  }
  return artifact.fileType === "markdown" ? "Markdown" : artifact.fileType
}

const truncateText = (value: string | undefined, maxLength = 180) => {
  if (!value) return ""
  if (value.length <= maxLength) return value
  return `${value.slice(0, maxLength).trim()}...`
}

const getBookmarkTitle = (bookmark: BookmarkedPair) =>
  truncateText(bookmark.user_message || bookmark.assistant_message, 64) ||
  "Saved conversation"

const getBookmarkPreview = (bookmark: BookmarkedPair) =>
  truncateText(bookmark.assistant_message || bookmark.user_message, 180)

const safePathForCreate = (path: string) => {
  const trimmed = path.trim()
  if (!trimmed) return ""
  return trimmed.toLowerCase().endsWith(".md") ? trimmed : `${trimmed}.md`
}

export const ArtifactsWorkspace: Component<{
  context?: "modal" | "sidebar"
  variant?: "workspace" | "reader"
  onOpenWorkspace?: () => void
}> = (props) => {
  const { activeThreadId, sessions } = useThreads()
  const modal = useModal()
  const agentId = () => activeThreadId() ?? "main"
  const threadTitle = () => {
    const activeId = activeThreadId()
    if (!activeId) return "Main Thread"
    return (
      sessions().find((session) => session.id === activeId)?.title || "Thread"
    )
  }

  const [selectedArtifactId, setSelectedArtifactId] = createSignal<
    string | null
  >(null)
  const [selectedBookmarkId, setSelectedBookmarkId] = createSignal<
    string | null
  >(null)
  const [searchQuery, setSearchQuery] = createSignal("")
  const [filter, setFilter] = createSignal<ArtifactFilter>("all")
  const [bookmarkCollectionFilterId, setBookmarkCollectionFilterId] =
    createSignal<string | null>(null)
  const [viewMode, setViewMode] = createSignal<ViewMode>("preview")
  const [showCreateForm, setShowCreateForm] = createSignal(false)
  const [createPath, setCreatePath] = createSignal("")
  const [createTitle, setCreateTitle] = createSignal("")
  const [createContent, setCreateContent] = createSignal("")
  const [draftTitle, setDraftTitle] = createSignal("")
  const [draftPath, setDraftPath] = createSignal("")
  const [draftContent, setDraftContent] = createSignal("")
  const [confirmDeleteId, setConfirmDeleteId] = createSignal<string | null>(
    null
  )
  const [confirmDeleteBookmarkId, setConfirmDeleteBookmarkId] = createSignal<
    string | null
  >(null)
  const [movingBookmarkId, setMovingBookmarkId] = createSignal<string | null>(
    null
  )
  const [handledInitialTarget, setHandledInitialTarget] = createSignal("")
  const [draftSourceArtifactId, setDraftSourceArtifactId] = createSignal<
    string | null
  >(null)
  const [draftSourceSignature, setDraftSourceSignature] = createSignal("")
  const [lastSavedDraftSignature, setLastSavedDraftSignature] = createSignal("")
  const [isWideViewport, setIsWideViewport] = createSignal(
    typeof window === "undefined"
      ? true
      : window.matchMedia("(min-width: 768px)").matches
  )
  const [mobileListHeight, setMobileListHeight] = createSignal(300)
  const [mobileDetailExpanded, setMobileDetailExpanded] = createSignal(false)
  const [mobileResizeDragged, setMobileResizeDragged] = createSignal(false)
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let workspaceRootRef: HTMLDivElement | undefined

  const artifactsQuery = useAgentArtifacts(agentId)
  const collectionsQuery = useCollections()
  const bookmarksQuery = useBookmarks()
  const selectedArtifact = createMemo(() => {
    const artifacts = artifactsQuery.data?.artifacts ?? []
    const id = selectedArtifactId()
    return artifacts.find((artifact) => artifact.id === id) ?? null
  })
  const selectedBookmark = createMemo(() => {
    const bookmarks = bookmarksQuery.data ?? []
    const id = selectedBookmarkId()
    return bookmarks.find((bookmark) => bookmark.id === id) ?? null
  })
  const hasSelectedItem = createMemo(
    () => !!selectedArtifact() || !!selectedBookmark()
  )
  const shouldAutoSelectFirstItem = createMemo(
    () => props.context === "sidebar" || isWideViewport()
  )
  const isReaderMode = () => props.variant === "reader"
  const isMobileSplitWorkspace = () =>
    props.context !== "sidebar" &&
    !isReaderMode() &&
    !isWideViewport() &&
    hasSelectedItem()
  const collectionTitles = createMemo(() => {
    const titles = new Map<string, string>()
    for (const collection of collectionsQuery.data ?? []) {
      titles.set(collection.id, collection.title)
    }
    return titles
  })
  const collectionTitleFor = (collectionId: string) =>
    collectionTitles().get(collectionId) ?? "Bookmark"

  const readQuery = useAgentArtifactRead(
    agentId,
    selectedArtifactId,
    () => selectedArtifact()?.editable ?? false
  )
  const createArtifact = useCreateAgentArtifact()
  const updateContent = useUpdateAgentArtifactContent()
  const renameArtifact = useRenameAgentArtifact()
  const deleteArtifact = useDeleteAgentArtifact()
  const deleteBookmark = useDeleteBookmark()
  const moveBookmark = useMoveBookmark()

  const selectArtifact = (artifact: AgentArtifact, shouldTrack = true) => {
    if (shouldTrack) {
      track("artifacts", { action: "select", type: artifact.artifactType })
      clearArtifactViewerRequest()
    }
    setSelectedArtifactId(artifact.id)
    setSelectedBookmarkId(null)
    setConfirmDeleteId(null)
    setConfirmDeleteBookmarkId(null)
    setViewMode("preview")
  }

  const selectBookmark = (bookmark: BookmarkedPair, shouldTrack = true) => {
    if (shouldTrack) {
      track("library", { action: "view_bookmark" })
    }
    setSelectedBookmarkId(bookmark.id)
    setSelectedArtifactId(null)
    setConfirmDeleteId(null)
    setConfirmDeleteBookmarkId(null)
  }

  const selectSavedItem = (item: SavedItem, shouldTrack = true) => {
    if (item.kind === "artifact") {
      selectArtifact(item.artifact, shouldTrack)
      return
    }
    selectBookmark(item.bookmark, shouldTrack)
  }

  const clearSelection = () => {
    setSelectedArtifactId(null)
    setSelectedBookmarkId(null)
    setConfirmDeleteId(null)
    setConfirmDeleteBookmarkId(null)
    setMovingBookmarkId(null)
  }

  const artifactMatchesFilter = (artifact: AgentArtifact) => {
    switch (filter()) {
      case "all":
        return true
      case "markdown":
        return artifact.fileType === "markdown"
      case "attachment":
      case "image_generation":
        return artifact.artifactType === filter()
      case "bookmark":
        return false
    }
  }

  const filteredItems = createMemo<SavedItem[]>(() => {
    const query = searchQuery().trim().toLowerCase()
    const selectedCollectionId = bookmarkCollectionFilterId()
    const items: SavedItem[] = []

    if (filter() !== "bookmark") {
      for (const artifact of artifactsQuery.data?.artifacts ?? []) {
        if (!artifactMatchesFilter(artifact)) continue
        if (
          query &&
          !artifact.title.toLowerCase().includes(query) &&
          !artifact.path.toLowerCase().includes(query) &&
          !artifact.fileType.toLowerCase().includes(query) &&
          !getArtifactKindLabel(artifact).toLowerCase().includes(query)
        ) {
          continue
        }
        items.push({
          kind: "artifact",
          id: artifact.id,
          artifact,
          timestamp: new Date(
            artifact.updatedAt || artifact.createdAt
          ).getTime(),
        })
      }
    }

    if (filter() === "all" || filter() === "bookmark") {
      for (const bookmark of bookmarksQuery.data ?? []) {
        const collectionTitle = collectionTitleFor(bookmark.collection_id)
        if (
          selectedCollectionId &&
          bookmark.collection_id !== selectedCollectionId
        ) {
          continue
        }
        if (
          query &&
          !collectionTitle.toLowerCase().includes(query) &&
          !(bookmark.user_message ?? "").toLowerCase().includes(query) &&
          !(bookmark.assistant_message ?? "").toLowerCase().includes(query)
        ) {
          continue
        }
        items.push({
          kind: "bookmark",
          id: bookmark.id,
          bookmark,
          timestamp: timestampValue(bookmark.bookmarked_at),
        })
      }
    }

    return items.sort((a, b) => b.timestamp - a.timestamp)
  })

  const listIsLoading = () =>
    filteredItems().length === 0 &&
    (artifactsQuery.isLoading ||
      bookmarksQuery.isLoading ||
      collectionsQuery.isLoading)
  const listHasError = () =>
    artifactsQuery.error || bookmarksQuery.error || collectionsQuery.error

  createEffect(() => {
    if (typeof window === "undefined") return
    const mediaQuery = window.matchMedia("(min-width: 768px)")
    const handleChange = () => setIsWideViewport(mediaQuery.matches)
    handleChange()
    mediaQuery.addEventListener("change", handleChange)
    onCleanup(() => mediaQuery.removeEventListener("change", handleChange))
  })

  createEffect(() => {
    const initialTarget =
      modal.getModalState(ModalId.artifacts)?.initialTabId ?? ""
    if (!initialTarget || initialTarget === handledInitialTarget()) return

    setHandledInitialTarget(initialTarget)

    if (initialTarget === "library" || initialTarget === "bookmarks") {
      setFilter("bookmark")
      return
    }

    if (initialTarget.startsWith("artifact:")) {
      const artifactId = initialTarget.slice("artifact:".length)
      setFilter("all")
      if (artifactId) {
        setSelectedArtifactId(artifactId)
        setSelectedBookmarkId(null)
        setViewMode("preview")
      }
      return
    }

    setFilter("all")
  })

  createEffect(() => {
    const requestedMode = selectedArtifactWorkspaceMode()
    if (requestedMode) {
      setFilter(requestedMode === "bookmarks" ? "bookmark" : "all")
      requestArtifactWorkspaceMode(null)
    }
  })

  createEffect(() => {
    const requestedId = selectedArtifactViewerId()
    if (!requestedId) return
    setFilter("all")
    setSelectedArtifactId(requestedId)
    setSelectedBookmarkId(null)
    setViewMode("preview")
  })

  createEffect(() => {
    if (filter() !== "bookmark" && bookmarkCollectionFilterId()) {
      setBookmarkCollectionFilterId(null)
    }
  })

  createEffect(() => {
    const items = filteredItems()
    const selectedKey = selectedArtifactId()
      ? `artifact:${selectedArtifactId()}`
      : selectedBookmarkId()
        ? `bookmark:${selectedBookmarkId()}`
        : ""
    const requestedId = selectedArtifactViewerId()
    if (requestedId) {
      const requestedItemIsVisible = items.some(
        (item) => item.kind === "artifact" && item.id === requestedId
      )
      if (!requestedItemIsVisible) {
        return
      }
      if (selectedArtifactId() !== requestedId) {
        setSelectedArtifactId(requestedId)
        setSelectedBookmarkId(null)
      }
      clearArtifactViewerRequest()
      return
    }

    if (items.length === 0) {
      if (!listIsLoading()) {
        setSelectedArtifactId(null)
        setSelectedBookmarkId(null)
      }
      return
    }

    const selectionIsVisible =
      !!selectedKey &&
      items.some((item) => `${item.kind}:${item.id}` === selectedKey)
    if (selectionIsVisible) return

    if (!shouldAutoSelectFirstItem()) {
      if (selectedKey) {
        setSelectedArtifactId(null)
        setSelectedBookmarkId(null)
      }
      return
    }

    selectSavedItem(items[0], false)
  })

  createEffect(() => {
    const artifact = selectedArtifact()
    if (!artifact) {
      setDraftTitle("")
      setDraftPath("")
      setDraftContent("")
      setDraftSourceArtifactId(null)
      setDraftSourceSignature("")
      setLastSavedDraftSignature("")
      return
    }

    const artifactChanged = draftSourceArtifactId() !== artifact.id
    if (!artifact.editable) {
      const signature = draftSignatureFor(
        artifact.id,
        artifact.title,
        artifact.path,
        ""
      )
      setDraftTitle(artifact.title)
      setDraftPath(artifact.path)
      setDraftContent("")
      setDraftSourceArtifactId(artifact.id)
      setDraftSourceSignature(signature)
      setLastSavedDraftSignature(signature)
      setViewMode("preview")
      return
    }

    const read = readQuery.data
    if (read?.artifact.id === artifact.id) {
      const nextSourceSignature = draftSignatureFor(
        read.artifact.id,
        read.artifact.title,
        read.artifact.path,
        read.content
      )
      const hasLocalDraftChanges =
        !artifactChanged &&
        !!draftSourceSignature() &&
        currentDraftSignature() !== draftSourceSignature()
      if (
        hasLocalDraftChanges &&
        currentDraftSignature() !== nextSourceSignature
      ) {
        return
      }

      setDraftTitle(read.artifact.title)
      setDraftPath(read.artifact.path)
      setDraftContent(read.content)
      setDraftSourceArtifactId(artifact.id)
      setDraftSourceSignature(nextSourceSignature)
      setLastSavedDraftSignature(nextSourceSignature)
      return
    }

    if (artifactChanged) {
      const signature = draftSignatureFor(
        artifact.id,
        artifact.title,
        artifact.path,
        ""
      )
      setDraftTitle(artifact.title)
      setDraftPath(artifact.path)
      setDraftContent("")
      setDraftSourceArtifactId(artifact.id)
      setDraftSourceSignature(signature)
      setLastSavedDraftSignature(signature)
    }
  })

  const selectedRead = () => {
    const artifact = selectedArtifact()
    const read = readQuery.data
    if (!artifact || read?.artifact.id !== artifact.id) return null
    return read
  }

  const currentDraftSignature = () => {
    const artifact = selectedArtifact()
    if (!artifact) return ""
    return draftSignatureFor(
      artifact.id,
      draftTitle(),
      draftPath(),
      draftContent()
    )
  }

  const contentIsDirty = () =>
    !!selectedArtifact()?.editable &&
    !!selectedRead() &&
    draftContent() !== selectedRead()!.content

  const metadataIsDirty = () => {
    const artifact = selectedArtifact()
    if (!artifact) return false
    return (
      draftTitle().trim() !== artifact.title ||
      draftPath().trim() !== artifact.path
    )
  }

  const isDirty = () =>
    (contentIsDirty() || metadataIsDirty()) &&
    currentDraftSignature() !== lastSavedDraftSignature()
  const isSaving = () => updateContent.isPending || renameArtifact.isPending
  const selectedIsTruncated = () => selectedRead()?.truncated ?? false

  const handleCopy = async (value: string, label: string) => {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      toast.success(`${label} copied`)
    } catch (error) {
      console.error("Failed to copy artifact value:", error)
      toast.error(`Failed to copy ${label.toLowerCase()}`)
    }
  }

  const handleCreateArtifact = async () => {
    const path = safePathForCreate(createPath())
    if (!path) {
      toast.error("Add a markdown path first")
      return
    }
    const artifact = await createArtifact.mutateAsync({
      agentId: agentId(),
      path,
      title: createTitle().trim(),
      content: createContent(),
      metadata: { source: "ditto-app" },
    })
    track("artifacts", { action: "create" })
    setSelectedArtifactId(artifact.id)
    setSelectedBookmarkId(null)
    setFilter("all")
    setShowCreateForm(false)
    setCreatePath("")
    setCreateTitle("")
    setCreateContent("")
    setViewMode("edit")
  }

  const handleSave = async (options?: { auto?: boolean }) => {
    const artifact = selectedArtifact()
    const read = selectedRead()
    const signature = currentDraftSignature()
    if (!artifact || !read || isSaving() || !isDirty()) return
    if (contentIsDirty() && read.truncated) {
      toast.error("Cannot save a truncated artifact window")
      return
    }

    try {
      let nextRevision = read.revision
      if (contentIsDirty()) {
        const updated = await updateContent.mutateAsync({
          agentId: agentId(),
          artifactId: artifact.id,
          content: draftContent(),
          title: draftTitle().trim(),
          baseRevision: nextRevision,
          silent: options?.auto,
        })
        nextRevision = updated.revision
      }

      if (metadataIsDirty()) {
        await renameArtifact.mutateAsync({
          agentId: agentId(),
          artifactId: artifact.id,
          path: draftPath().trim(),
          title: draftTitle().trim(),
          baseRevision: nextRevision,
          silent: options?.auto,
        })
      }

      setLastSavedDraftSignature(signature)
      track("artifacts", { action: options?.auto ? "autosave" : "save" })
    } catch (error) {
      console.error("Failed to save artifact:", error)
    }
  }

  const flushAutosave = () => {
    if (!isDirty() || isSaving() || selectedIsTruncated()) return
    void handleSave({ auto: true })
  }

  createEffect(() => {
    if (
      !isDirty() ||
      isSaving() ||
      selectedIsTruncated() ||
      !selectedArtifact()?.editable ||
      !selectedRead()
    ) {
      return
    }

    let cancelIdleSave = () => {}
    const timeout = window.setTimeout(() => {
      cancelIdleSave = scheduleIdleTask(() => {
        void handleSave({ auto: true })
      })
    }, 3000)

    onCleanup(() => {
      window.clearTimeout(timeout)
      cancelIdleSave()
    })
  })

  createEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return
    }

    const handleBeforeUnload = () => flushAutosave()
    const handlePageHide = () => flushAutosave()
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushAutosave()
      }
    }

    window.addEventListener("beforeunload", handleBeforeUnload)
    window.addEventListener("pagehide", handlePageHide)
    document.addEventListener("visibilitychange", handleVisibilityChange)

    onCleanup(() => {
      window.removeEventListener("beforeunload", handleBeforeUnload)
      window.removeEventListener("pagehide", handlePageHide)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
    })
  })

  const handleDelete = async (artifact: AgentArtifact) => {
    if (confirmDeleteId() !== artifact.id) {
      setConfirmDeleteId(artifact.id)
      return
    }
    await deleteArtifact.mutateAsync({
      agentId: agentId(),
      artifactId: artifact.id,
    })
    track("artifacts", { action: "delete", type: artifact.artifactType })
    setConfirmDeleteId(null)
    setSelectedArtifactId(null)
  }

  const handleMoveBookmark = async (
    bookmark: BookmarkedPair,
    targetCollectionId: string
  ) => {
    track("library", { action: "move_bookmark" })
    setMovingBookmarkId(null)
    await moveBookmark.mutateAsync({ bookmark, targetCollectionId })
  }

  const handleDeleteBookmark = async (bookmark: BookmarkedPair) => {
    if (confirmDeleteBookmarkId() !== bookmark.id) {
      setConfirmDeleteBookmarkId(bookmark.id)
      return
    }
    track("library", { action: "delete_bookmark" })
    await deleteBookmark.mutateAsync(bookmark.id)
    setConfirmDeleteBookmarkId(null)
    setSelectedBookmarkId(null)
  }

  const openDownload = (artifact: AgentArtifact) => {
    if (!artifact.downloadURL) return
    window.open(artifact.downloadURL, "_blank", "noopener,noreferrer")
    track("artifacts", { action: "open_download", type: artifact.artifactType })
  }

  const clampMobileListHeight = (height: number) => {
    const rootHeight =
      workspaceRootRef?.getBoundingClientRect().height ??
      (typeof window === "undefined" ? 640 : window.innerHeight)
    const minListHeight = 0
    const minViewerHeight = 180
    return Math.max(
      minListHeight,
      Math.min(height, Math.max(minListHeight, rootHeight - minViewerHeight))
    )
  }

  const setClampedMobileListHeight = (height: number) => {
    setMobileListHeight(clampMobileListHeight(height))
  }

  createEffect(
    on(isMobileSplitWorkspace, (enabled) => {
      if (!enabled) return
      setClampedMobileListHeight(mobileListHeight())
    })
  )

  const toggleMobileDetailSize = () => {
    const rootHeight =
      workspaceRootRef?.getBoundingClientRect().height ??
      (typeof window === "undefined" ? 640 : window.innerHeight)

    if (mobileDetailExpanded()) {
      setClampedMobileListHeight(Math.min(300, rootHeight * 0.45))
      setMobileDetailExpanded(false)
      return
    }

    setClampedMobileListHeight(0)
    setMobileDetailExpanded(true)
  }

  const handleMobileDividerPointerDown = (event: PointerEvent) => {
    if (!isMobileSplitWorkspace()) return

    const startY = event.clientY
    const rootTop = workspaceRootRef?.getBoundingClientRect().top ?? 0
    const target = event.currentTarget as HTMLElement
    setMobileResizeDragged(false)
    target.setPointerCapture?.(event.pointerId)

    const handleMove = (moveEvent: PointerEvent) => {
      const delta = Math.abs(moveEvent.clientY - startY)
      if (delta > 4) {
        setMobileResizeDragged(true)
      }
      setMobileDetailExpanded(false)
      setClampedMobileListHeight(moveEvent.clientY - rootTop)
      moveEvent.preventDefault()
    }

    const handleEnd = () => {
      window.removeEventListener("pointermove", handleMove)
      window.removeEventListener("pointerup", handleEnd)
      window.removeEventListener("pointercancel", handleEnd)
      window.setTimeout(() => setMobileResizeDragged(false), 0)
    }

    window.addEventListener("pointermove", handleMove, { passive: false })
    window.addEventListener("pointerup", handleEnd)
    window.addEventListener("pointercancel", handleEnd)
  }

  const mobileListPaneStyle = () =>
    isMobileSplitWorkspace()
      ? {
          height: `${mobileListHeight()}px`,
        }
      : undefined

  return (
    <div
      ref={(el) => {
        workspaceRootRef = el
      }}
      class={cn(
        "flex h-full min-h-0 flex-col overflow-hidden bg-background",
        props.context === "sidebar" && "border-t border-border"
      )}
    >
      <div
        class={cn(
          "flex h-full min-h-0 flex-col overflow-hidden bg-background",
          props.context !== "sidebar" && "md:flex-row"
        )}
      >
        <Show when={!isReaderMode()}>
          <aside
            style={mobileListPaneStyle()}
            class={cn(
              "flex min-h-0 flex-col overflow-hidden border-border",
              props.context === "sidebar"
                ? "h-[300px] shrink-0 border-b"
                : isMobileSplitWorkspace()
                  ? "shrink-0 border-b"
                  : hasSelectedItem()
                    ? "h-[300px] shrink-0 border-b md:h-auto md:w-[340px] md:shrink-0 md:border-b-0 md:border-r"
                    : "flex-1 border-b md:h-auto md:w-[340px] md:flex-none md:shrink-0 md:border-b-0 md:border-r"
            )}
          >
            <div class="space-y-3 border-b border-border p-3">
              <div class="flex items-center justify-between gap-3">
                <div class="min-w-0">
                  <p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Workspace
                  </p>
                  <p class="truncate text-sm font-semibold">{threadTitle()}</p>
                </div>
                <Button
                  size="sm"
                  onClick={() => setShowCreateForm((open) => !open)}
                  class="h-8 px-2.5"
                >
                  <Plus class="h-4 w-4" />
                  <span>New</span>
                </Button>
              </div>

              <div class="relative">
                <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchQuery()}
                  onInput={(event) => setSearchQuery(event.currentTarget.value)}
                  placeholder="Search artifacts and bookmarks..."
                  class="h-9 pl-9"
                />
              </div>

              <div class="flex flex-wrap gap-1.5">
                <For each={filterOptions}>
                  {(option) => (
                    <button
                      type="button"
                      onClick={() => setFilter(option.id)}
                      class={cn(
                        "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                        filter() === option.id
                          ? "border-blue-400/60 bg-blue-500/15 text-blue-200"
                          : "border-border bg-muted/20 text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                      )}
                    >
                      {option.label}
                    </button>
                  )}
                </For>
              </div>

              <Show
                when={
                  filter() === "bookmark" &&
                  (collectionsQuery.data?.length ?? 0)
                }
              >
                <div class="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  <span class="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border bg-muted/20 px-2 text-[11px] font-medium text-muted-foreground">
                    <Folder class="h-3.5 w-3.5" />
                    Folders
                  </span>
                  <button
                    type="button"
                    onClick={() => setBookmarkCollectionFilterId(null)}
                    class={cn(
                      "h-7 shrink-0 rounded-md border px-2 text-[11px] font-medium transition-colors",
                      !bookmarkCollectionFilterId()
                        ? "border-blue-400/60 bg-blue-500/15 text-blue-200"
                        : "border-border bg-muted/20 text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                    )}
                  >
                    All
                  </button>
                  <For each={collectionsQuery.data ?? []}>
                    {(collection) => (
                      <button
                        type="button"
                        onClick={() =>
                          setBookmarkCollectionFilterId(collection.id)
                        }
                        class={cn(
                          "h-7 max-w-[150px] shrink-0 truncate rounded-md border px-2 text-[11px] font-medium transition-colors",
                          bookmarkCollectionFilterId() === collection.id
                            ? "border-blue-400/60 bg-blue-500/15 text-blue-200"
                            : "border-border bg-muted/20 text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                        )}
                      >
                        {collection.title}
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </div>

            <Show when={showCreateForm()}>
              <div class="space-y-2 border-b border-border bg-muted/20 p-3">
                <Input
                  value={createPath()}
                  onInput={(event) => setCreatePath(event.currentTarget.value)}
                  placeholder="notes/project-plan.md"
                  class="h-8"
                />
                <Input
                  value={createTitle()}
                  onInput={(event) => setCreateTitle(event.currentTarget.value)}
                  placeholder="Optional title"
                  class="h-8"
                />
                <Textarea
                  value={createContent()}
                  onInput={(event) =>
                    setCreateContent(event.currentTarget.value)
                  }
                  placeholder="# New artifact"
                  class="max-h-28 min-h-20 resize-none text-sm"
                />
                <div class="flex justify-end gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setShowCreateForm(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleCreateArtifact}
                    disabled={createArtifact.isPending}
                  >
                    <Show
                      when={createArtifact.isPending}
                      fallback={<Check class="h-4 w-4" />}
                    >
                      <Loader2 class="h-4 w-4 animate-spin" />
                    </Show>
                    Create
                  </Button>
                </div>
              </div>
            </Show>

            <div class="min-h-0 flex-1 overflow-auto p-2">
              <Show when={listHasError()}>
                <div class="mb-2 rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
                  <div class="flex items-center justify-between gap-2">
                    <span>Some saved items did not load.</span>
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 font-medium text-destructive hover:underline"
                      onClick={() => {
                        artifactsQuery.refetch()
                        bookmarksQuery.refetch()
                        collectionsQuery.refetch()
                      }}
                    >
                      <RefreshCw class="h-3 w-3" />
                      Retry
                    </button>
                  </div>
                </div>
              </Show>
              <Switch>
                <Match when={listIsLoading()}>
                  <ArtifactListSkeleton />
                </Match>
                <Match when={filteredItems().length === 0}>
                  <div class="flex h-full flex-col items-center justify-center px-6 text-center">
                    <Briefcase class="h-10 w-10 text-muted-foreground/50" />
                    <p class="mt-3 text-sm font-medium">No saved items yet</p>
                    <p class="mt-1 text-xs text-muted-foreground">
                      Ask Ditto to create a markdown artifact, or bookmark a
                      useful exchange.
                    </p>
                  </div>
                </Match>
                <Match when={true}>
                  <div class="space-y-1">
                    <For each={filteredItems()}>
                      {(item) => (
                        <SavedItemListItem
                          item={item}
                          collectionTitle={
                            item.kind === "bookmark"
                              ? collectionTitleFor(item.bookmark.collection_id)
                              : undefined
                          }
                          selected={
                            item.kind === "artifact"
                              ? selectedArtifactId() === item.id
                              : selectedBookmarkId() === item.id
                          }
                          onSelect={() => selectSavedItem(item)}
                        />
                      )}
                    </For>
                  </div>
                </Match>
              </Switch>
            </div>
          </aside>
        </Show>

        <Show when={isMobileSplitWorkspace()}>
          <div
            class="relative z-10 flex h-9 shrink-0 cursor-row-resize items-center justify-center border-y border-border bg-background/95 shadow-[0_8px_18px_rgba(0,0,0,0.28)]"
            style={{ "touch-action": "none" }}
            onPointerDown={handleMobileDividerPointerDown}
          >
            <button
              type="button"
              class="inline-flex h-7 min-w-32 items-center justify-center gap-2 rounded-full border border-blue-400/50 bg-blue-500/15 px-4 text-blue-100 shadow-sm active:scale-95"
              onClick={() => {
                if (mobileResizeDragged()) return
                toggleMobileDetailSize()
              }}
              aria-label={
                mobileDetailExpanded()
                  ? "Restore artifact split view"
                  : "Expand artifact viewer"
              }
            >
              <GripHorizontal class="h-4 w-4" />
              <ChevronDown
                class={cn(
                  "h-4 w-4 transition-transform",
                  mobileDetailExpanded() && "rotate-180"
                )}
              />
            </button>
          </div>
        </Show>

        <section
          class={cn(
            "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
            props.context !== "sidebar" &&
              !hasSelectedItem() &&
              !isReaderMode() &&
              "hidden md:flex"
          )}
        >
          <Show
            keyed
            when={selectedArtifact()}
            fallback={
              <Show
                keyed
                when={selectedBookmark()}
                fallback={
                  <div class="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
                    <SplitSquareHorizontal class="h-10 w-10 text-muted-foreground/50" />
                    <p class="text-sm font-medium">Select a saved item</p>
                    <p class="max-w-sm text-xs text-muted-foreground">
                      Artifacts and bookmarks live together here so search can
                      span generated files and saved exchanges.
                    </p>
                  </div>
                }
              >
                {(bookmark) => (
                  <BookmarkDetailPane
                    bookmark={bookmark}
                    collectionTitle={collectionTitleFor(bookmark.collection_id)}
                    collections={collectionsQuery.data ?? []}
                    moving={movingBookmarkId() === bookmark.id}
                    confirmDelete={confirmDeleteBookmarkId() === bookmark.id}
                    isMoving={moveBookmark.isPending}
                    isDeleting={deleteBookmark.isPending}
                    onToggleMove={() =>
                      setMovingBookmarkId((current) =>
                        current === bookmark.id ? null : bookmark.id
                      )
                    }
                    onMove={(collectionId) =>
                      handleMoveBookmark(bookmark, collectionId)
                    }
                    onDelete={() => handleDeleteBookmark(bookmark)}
                    onCancelDelete={() => setConfirmDeleteBookmarkId(null)}
                    onClose={clearSelection}
                  />
                )}
              </Show>
            }
          >
            {(artifact) => {
              const ArtifactIcon = getArtifactIcon(artifact)
              return (
                <>
                  <div class="shrink-0 border-b border-border p-3">
                    <div class="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                      <div class="min-w-0 flex-1">
                        <div class="flex items-center gap-2 text-xs text-muted-foreground">
                          <ArtifactIcon class="h-4 w-4 text-blue-400" />
                          <span>{getArtifactKindLabel(artifact)}</span>
                          <span>rev {artifact.revision}</span>
                        </div>
                        <Show
                          when={isReaderMode()}
                          fallback={
                            <div
                              class={cn(
                                "mt-2 grid gap-2",
                                props.context !== "sidebar" &&
                                  "md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]"
                              )}
                            >
                              <Input
                                value={draftTitle()}
                                onInput={(event) =>
                                  setDraftTitle(event.currentTarget.value)
                                }
                                class="h-9 font-medium"
                                aria-label="Artifact title"
                                disabled={!artifact.editable}
                              />
                              <Show
                                when={
                                  props.context !== "sidebar" &&
                                  isWideViewport()
                                }
                              >
                                <Input
                                  value={draftPath()}
                                  onInput={(event) =>
                                    setDraftPath(event.currentTarget.value)
                                  }
                                  class="h-9 font-mono text-xs"
                                  aria-label="Artifact path"
                                  disabled={!artifact.editable}
                                />
                              </Show>
                            </div>
                          }
                        >
                          <h3 class="mt-1 truncate text-sm font-semibold">
                            {artifact.title || artifact.path}
                          </h3>
                        </Show>
                      </div>

                      <Show
                        when={isReaderMode()}
                        fallback={
                          <div class="flex flex-wrap items-center gap-2">
                            <Show when={artifact.editable}>
                              <div class="inline-flex rounded-md border border-border bg-muted/20 p-0.5">
                                <button
                                  type="button"
                                  onClick={() => setViewMode("preview")}
                                  class={cn(
                                    "rounded px-2.5 py-1 text-xs font-medium transition-colors",
                                    viewMode() === "preview"
                                      ? "bg-background text-foreground shadow-sm"
                                      : "text-muted-foreground hover:text-foreground"
                                  )}
                                >
                                  Preview
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setViewMode("edit")}
                                  class={cn(
                                    "rounded px-2.5 py-1 text-xs font-medium transition-colors",
                                    viewMode() === "edit"
                                      ? "bg-background text-foreground shadow-sm"
                                      : "text-muted-foreground hover:text-foreground"
                                  )}
                                >
                                  Edit
                                </button>
                              </div>
                              <Button
                                size="sm"
                                onClick={() => {
                                  void handleSave()
                                }}
                                disabled={
                                  !isDirty() ||
                                  isSaving() ||
                                  selectedIsTruncated()
                                }
                              >
                                <Show
                                  when={isSaving()}
                                  fallback={<Save class="h-4 w-4" />}
                                >
                                  <Loader2 class="h-4 w-4 animate-spin" />
                                </Show>
                                Save
                              </Button>
                            </Show>
                            <Button
                              size="icon"
                              variant="ghost"
                              class="h-8 w-8"
                              onClick={() => handleCopy(artifact.path, "Path")}
                              aria-label="Copy artifact path"
                            >
                              <Copy class="h-4 w-4" />
                            </Button>
                            <Show when={artifact.downloadURL}>
                              <Button
                                size="icon"
                                variant="ghost"
                                class="h-8 w-8"
                                onClick={() => openDownload(artifact)}
                                aria-label="Open artifact file"
                              >
                                <ExternalLink class="h-4 w-4" />
                              </Button>
                            </Show>
                            <Button
                              size="sm"
                              variant={
                                confirmDeleteId() === artifact.id
                                  ? "destructive"
                                  : "ghost"
                              }
                              class="h-8"
                              onClick={() => handleDelete(artifact)}
                              disabled={deleteArtifact.isPending}
                            >
                              <Trash2 class="h-4 w-4" />
                              <span>
                                {confirmDeleteId() === artifact.id
                                  ? "Confirm"
                                  : "Delete"}
                              </span>
                            </Button>
                            <Show when={confirmDeleteId() === artifact.id}>
                              <Button
                                size="icon"
                                variant="ghost"
                                class="h-8 w-8"
                                onClick={() => setConfirmDeleteId(null)}
                                aria-label="Cancel delete"
                              >
                                <X class="h-4 w-4" />
                              </Button>
                            </Show>
                          </div>
                        }
                      >
                        <Show when={props.onOpenWorkspace}>
                          <Button
                            size="sm"
                            variant="outline"
                            class="h-8 shrink-0"
                            onClick={props.onOpenWorkspace}
                          >
                            <FolderOpen class="h-4 w-4" />
                            Workspace
                          </Button>
                        </Show>
                      </Show>
                    </div>

                    <div
                      class={cn(
                        "mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground",
                        isReaderMode() && "sr-only"
                      )}
                    >
                      <span class="inline-flex items-center gap-1">
                        <Clock class="h-3.5 w-3.5" />
                        Updated {formatTimestamp(artifact.updatedAt)}
                      </span>
                      <span>{artifact.totalLines} lines</span>
                      <Show when={artifact.messageRole}>
                        <span>{artifact.messageRole} message artifact</span>
                      </Show>
                      <Show when={isDirty()}>
                        <span class="text-blue-300">Unsaved changes</span>
                      </Show>
                    </div>
                  </div>

                  <Show when={selectedIsTruncated()}>
                    <div class="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
                      Showing the first 400 lines. Editing is disabled until the
                      backend exposes a full-content read.
                    </div>
                  </Show>

                  <div class="min-h-0 flex-1 overflow-hidden">
                    <ArtifactBody
                      artifact={artifact}
                      readLoading={readQuery.isLoading || readQuery.isFetching}
                      readError={readQuery.error}
                      viewMode={isReaderMode() ? "preview" : viewMode()}
                      content={draftContent()}
                      setContent={setDraftContent}
                      onSave={handleSave}
                      canEdit={!selectedIsTruncated() && !isReaderMode()}
                      twoPane={props.context !== "sidebar" && !isReaderMode()}
                      readerMode={isReaderMode()}
                    />
                  </div>
                </>
              )
            }}
          </Show>
        </section>
      </div>
    </div>
  )
}

const ArtifactsModal: Component = () => {
  const { activeThreadId, sessions } = useThreads()
  const modal = useModal()
  const [isSmallViewport, setIsSmallViewport] = createSignal(
    typeof window === "undefined"
      ? false
      : window.matchMedia("(max-width: 767px)").matches
  )
  const threadTitle = () => {
    const activeId = activeThreadId()
    if (!activeId) return "Main Thread"
    return (
      sessions().find((session) => session.id === activeId)?.title || "Thread"
    )
  }
  const initialTarget = () =>
    modal.getModalState(ModalId.artifacts)?.initialTabId ?? ""
  const isArtifactLaunch = () => initialTarget().startsWith("artifact:")
  const [readerMode, setReaderMode] = createSignal(
    isSmallViewport() && isArtifactLaunch()
  )

  createEffect(() => {
    if (typeof window === "undefined") return
    const mediaQuery = window.matchMedia("(max-width: 767px)")
    const handleChange = () => setIsSmallViewport(mediaQuery.matches)
    handleChange()
    mediaQuery.addEventListener("change", handleChange)
    onCleanup(() => mediaQuery.removeEventListener("change", handleChange))
  })

  createEffect(
    on(
      () => initialTarget(),
      (target) => {
        setReaderMode(isSmallViewport() && target.startsWith("artifact:"))
      }
    )
  )

  const openFullWorkspace = () => {
    setReaderMode(false)
    modal.createCloseHandler(ModalId.artifacts)()
    window.setTimeout(() => {
      modal.createOpenHandler(ModalId.artifacts, "artifacts")()
    }, 0)
  }

  const headerRight = (
    <div class="hidden sm:flex items-center gap-2 text-xs text-muted-foreground">
      <FolderOpen class="h-4 w-4 text-blue-400" />
      <span class="max-w-[220px] truncate">{threadTitle()}</span>
    </div>
  )

  return (
    <Modal
      id={ModalId.artifacts}
      title={readerMode() ? "Artifact" : "Artifacts"}
      icon={<Briefcase class="h-5 w-5 text-blue-400" />}
      headerRightContent={headerRight}
      initialSize={{ width: 1120, height: 760 }}
      fullScreen={!(isSmallViewport() && isArtifactLaunch())}
      mobileDock={isSmallViewport() && isArtifactLaunch() ? "top" : undefined}
      mobileDockSize="52dvh"
      useGradientTitle={false}
    >
      <ArtifactsWorkspace
        context="modal"
        variant={readerMode() ? "reader" : "workspace"}
        onOpenWorkspace={openFullWorkspace}
      />
    </Modal>
  )
}

const SavedItemListItem: Component<{
  item: SavedItem
  collectionTitle?: string
  selected: boolean
  onSelect: () => void
}> = (props) => {
  const isArtifact = () => props.item.kind === "artifact"
  const artifact = () =>
    props.item.kind === "artifact" ? props.item.artifact : null
  const bookmark = () =>
    props.item.kind === "bookmark" ? props.item.bookmark : null
  const ItemIcon = () => {
    const itemArtifact = artifact()
    return itemArtifact ? getArtifactIcon(itemArtifact) : BookmarkCheck
  }

  return (
    <button
      type="button"
      onClick={props.onSelect}
      class={cn(
        "w-full rounded-md border p-3 text-left transition-colors",
        props.selected
          ? "border-blue-400/60 bg-blue-500/15"
          : "border-transparent hover:border-border hover:bg-muted/40"
      )}
    >
      <div class="flex items-start gap-3">
        <div
          class={cn(
            "mt-0.5 rounded-md border p-1.5",
            props.selected
              ? "border-blue-400/40 bg-blue-500/15 text-blue-300"
              : "border-border bg-muted/30 text-muted-foreground"
          )}
        >
          {(() => {
            const Icon = ItemIcon()
            return <Icon class="h-4 w-4" />
          })()}
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex items-center justify-between gap-2">
            <p class="truncate text-sm font-medium">
              <Show
                when={artifact()}
                fallback={bookmark() ? getBookmarkTitle(bookmark()!) : ""}
              >
                {(itemArtifact) => itemArtifact().title}
              </Show>
            </p>
            <span class="shrink-0 text-[10px] text-muted-foreground">
              <Show when={isArtifact()} fallback="saved">
                r{artifact()?.revision}
              </Show>
            </span>
          </div>
          <p
            class={cn(
              "mt-1 truncate text-[11px] text-muted-foreground",
              isArtifact() && "font-mono"
            )}
          >
            <Show
              when={artifact()}
              fallback={bookmark() ? getBookmarkPreview(bookmark()!) : ""}
            >
              {(itemArtifact) => itemArtifact().path}
            </Show>
          </p>
          <div class="mt-2 flex flex-wrap gap-2 text-[11px] text-muted-foreground">
            <Show
              when={artifact()}
              fallback={
                <>
                  <span>Bookmark</span>
                  <span>{props.collectionTitle ?? "Folder"}</span>
                  <span>
                    {bookmark()
                      ? formatTimestamp(bookmark()!.bookmarked_at)
                      : "Unknown"}
                  </span>
                </>
              }
            >
              {(itemArtifact) => (
                <>
                  <span>{getArtifactKindLabel(itemArtifact())}</span>
                  <span>{itemArtifact().totalLines} lines</span>
                  <span>{formatTimestamp(itemArtifact().updatedAt)}</span>
                </>
              )}
            </Show>
          </div>
        </div>
      </div>
    </button>
  )
}

const BookmarkDetailPane: Component<{
  bookmark: BookmarkedPair
  collectionTitle: string
  collections: Array<{ id: string; title: string }>
  moving: boolean
  confirmDelete: boolean
  isMoving: boolean
  isDeleting: boolean
  onToggleMove: () => void
  onMove: (collectionId: string) => void
  onDelete: () => void
  onCancelDelete: () => void
  onClose: () => void
}> = (props) => {
  const availableCollections = () =>
    props.collections.filter(
      (collection) => collection.id !== props.bookmark.collection_id
    )

  return (
    <>
      <div class="shrink-0 border-b border-border p-3">
        <div class="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2 text-xs text-muted-foreground">
              <BookmarkCheck class="h-4 w-4 text-blue-400" />
              <span>Bookmark</span>
              <span>{props.collectionTitle}</span>
              <span>Saved {formatTimestamp(props.bookmark.bookmarked_at)}</span>
            </div>
            <h2 class="mt-2 truncate text-base font-semibold">
              {getBookmarkTitle(props.bookmark)}
            </h2>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <Button
              size="icon"
              variant="ghost"
              class="h-8 w-8 md:hidden"
              onClick={props.onClose}
              aria-label="Close bookmark detail"
            >
              <X class="h-4 w-4" />
            </Button>
            <Show when={availableCollections().length > 0}>
              <div class="relative">
                <Button
                  size="sm"
                  variant="outline"
                  class="h-8"
                  onClick={props.onToggleMove}
                  disabled={props.isMoving}
                >
                  <FolderInput class="h-4 w-4" />
                  Move
                  <ChevronDown class="h-4 w-4" />
                </Button>
                <Show when={props.moving}>
                  <div class="absolute right-0 top-9 z-20 min-w-[180px] rounded-md border border-border bg-popover py-1 shadow-lg">
                    <p class="px-3 py-1.5 text-xs font-medium text-muted-foreground">
                      Move to folder
                    </p>
                    <For each={availableCollections()}>
                      {(collection) => (
                        <button
                          type="button"
                          class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-muted/60"
                          onClick={() => props.onMove(collection.id)}
                        >
                          <Folder class="h-3.5 w-3.5 text-muted-foreground" />
                          <span class="truncate">{collection.title}</span>
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </Show>

            <Button
              size="sm"
              variant={props.confirmDelete ? "destructive" : "ghost"}
              class="h-8"
              onClick={props.onDelete}
              disabled={props.isDeleting}
            >
              <Trash2 class="h-4 w-4" />
              <span>{props.confirmDelete ? "Confirm" : "Delete"}</span>
            </Button>
            <Show when={props.confirmDelete}>
              <Button
                size="icon"
                variant="ghost"
                class="h-8 w-8"
                onClick={props.onCancelDelete}
                aria-label="Cancel bookmark delete"
              >
                <X class="h-4 w-4" />
              </Button>
            </Show>
          </div>
        </div>
      </div>

      <div class="min-h-0 flex-1 overflow-auto bg-muted/10 p-5">
        <div class="mx-auto max-w-3xl space-y-4 lg:max-w-none">
          <Show when={props.bookmark.user_message}>
            <section class="rounded-md border border-border bg-card p-5">
              <div class="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-blue-300">
                <div class="h-px w-8 bg-blue-400/50" />
                You
              </div>
              <MarkdownRenderer class="artifact-markdown-preview">
                {props.bookmark.user_message!}
              </MarkdownRenderer>
            </section>
          </Show>

          <Show when={props.bookmark.assistant_message}>
            <section class="rounded-md border border-border bg-card p-5">
              <div class="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <div class="h-px w-8 bg-muted-foreground/40" />
                Ditto
              </div>
              <MarkdownRenderer class="artifact-markdown-preview">
                {props.bookmark.assistant_message!}
              </MarkdownRenderer>
            </section>
          </Show>
        </div>
      </div>
    </>
  )
}

const ArtifactListSkeleton: Component = () => (
  <div class="space-y-2">
    <For each={[0, 1, 2, 3]}>
      {() => (
        <div class="rounded-md border border-border p-3">
          <div class="h-4 w-2/3 animate-skeleton-pulse rounded bg-muted/60" />
          <div class="mt-2 h-3 w-full animate-skeleton-pulse rounded bg-muted/50" />
          <div class="mt-3 h-3 w-1/2 animate-skeleton-pulse rounded bg-muted/40" />
        </div>
      )}
    </For>
  </div>
)

const ArtifactBody: Component<{
  artifact: AgentArtifact
  readLoading: boolean
  readError: Error | null
  viewMode: ViewMode
  content: string
  setContent: (value: string) => void
  onSave: () => void | Promise<void>
  canEdit: boolean
  twoPane: boolean
  readerMode?: boolean
}> = (props) => {
  return (
    <Switch>
      <Match when={props.artifact.editable && props.readLoading}>
        <div class="flex h-full min-h-[360px] items-center justify-center gap-3 text-sm text-muted-foreground">
          <Loader2 class="h-5 w-5 animate-spin" />
          Loading artifact content
        </div>
      </Match>
      <Match when={props.artifact.editable && props.readError}>
        <div class="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 p-8 text-center">
          <AlertCircle class="h-8 w-8 text-destructive" />
          <div>
            <p class="text-sm font-medium">Content did not load</p>
            <p class="mt-1 text-xs text-muted-foreground">
              The artifact metadata is available, but the markdown body could
              not be read.
            </p>
          </div>
        </div>
      </Match>
      <Match when={props.artifact.editable}>
        <Show
          when={props.viewMode === "edit"}
          fallback={
            <div
              class={cn(
                "h-full min-h-0 overflow-auto overscroll-contain bg-muted/10",
                props.readerMode ? "p-3" : "p-5"
              )}
              style={{
                "touch-action": "pan-y",
                "-webkit-overflow-scrolling": "touch",
              }}
            >
              <div
                class={cn(
                  "mx-auto max-w-3xl",
                  props.readerMode
                    ? "px-1 pb-6 pt-1"
                    : "rounded-md border border-border bg-card p-5 lg:max-w-none"
                )}
              >
                <MarkdownRenderer class="artifact-markdown-preview">
                  {props.content}
                </MarkdownRenderer>
              </div>
            </div>
          }
        >
          <Suspense fallback={<EditorPaneSkeleton />}>
            <div
              class={cn(
                "grid h-full min-h-0 grid-rows-[minmax(0,1fr)]",
                props.twoPane &&
                  "lg:grid-cols-[minmax(0,1fr)_minmax(360px,0.9fr)] lg:grid-rows-[minmax(0,1fr)]"
              )}
            >
              <div
                class={cn(
                  "min-h-0 border-b border-border bg-[#0f1115]",
                  props.twoPane && "lg:border-b-0 lg:border-r"
                )}
              >
                <MarkdownMonacoEditor
                  value={props.content}
                  onChange={props.setContent}
                  onSave={props.onSave}
                  readOnly={!props.canEdit}
                />
              </div>
              <Show when={props.twoPane}>
                <div class="hidden min-h-0 overflow-auto bg-muted/10 p-5 lg:block">
                  <div class="mx-auto max-w-3xl rounded-md border border-border bg-card p-5 lg:max-w-none">
                    <MarkdownRenderer class="artifact-markdown-preview">
                      {props.content}
                    </MarkdownRenderer>
                  </div>
                </div>
              </Show>
            </div>
          </Suspense>
        </Show>
      </Match>
      <Match when={props.artifact.downloadURL}>
        <div class="flex h-full min-h-[360px] flex-col items-center justify-center gap-4 p-8 text-center">
          <FileImage class="h-12 w-12 text-blue-300" />
          <div>
            <p class="text-sm font-medium">{props.artifact.title}</p>
            <p class="mt-1 text-xs text-muted-foreground">
              {getArtifactKindLabel(props.artifact)} stored from this thread.
            </p>
          </div>
          <Button
            variant="outline"
            onClick={() =>
              window.open(
                props.artifact.downloadURL,
                "_blank",
                "noopener,noreferrer"
              )
            }
          >
            <ExternalLink class="h-4 w-4" />
            Open file
          </Button>
        </div>
      </Match>
      <Match when={true}>
        <div class="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 p-8 text-center">
          <File class="h-10 w-10 text-muted-foreground/50" />
          <p class="text-sm font-medium">No preview available</p>
          <p class="max-w-sm text-xs text-muted-foreground">
            Ditto saved this artifact, but the current response does not include
            inline content or a downloadable file URL.
          </p>
        </div>
      </Match>
    </Switch>
  )
}

const EditorPaneSkeleton: Component = () => (
  <div class="grid h-full min-h-0 grid-rows-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(360px,0.9fr)] lg:grid-rows-[minmax(0,1fr)]">
    <div class="flex min-h-[360px] items-center justify-center gap-2 border-b border-border bg-[#0f1115] text-sm text-muted-foreground lg:border-b-0 lg:border-r">
      <Loader2 class="h-4 w-4 animate-spin" />
      Loading editor
    </div>
    <div class="hidden min-h-0 bg-muted/10 p-5 lg:block">
      <div class="rounded-md border border-border bg-card p-5">
        <div class="h-5 w-1/2 animate-skeleton-pulse rounded bg-muted/60" />
        <div class="mt-4 space-y-2">
          <div class="h-3 w-full animate-skeleton-pulse rounded bg-muted/50" />
          <div class="h-3 w-5/6 animate-skeleton-pulse rounded bg-muted/40" />
          <div class="h-3 w-2/3 animate-skeleton-pulse rounded bg-muted/40" />
        </div>
      </div>
    </div>
  </div>
)

export default ArtifactsModal
