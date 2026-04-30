import {
  AlertCircle,
  ArrowLeft,
  BookmarkCheck,
  Briefcase,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  File,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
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
  Match,
  on,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import { toast } from "sonner-solid"
import type { AgentArtifact } from "@/api/agentArtifacts"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import Modal from "@/components/modals/Modal"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  type AgentArtifactListFilters,
  useAgentArtifactRead,
  useAgentArtifactsInfinite,
  useCreateAgentArtifact,
  useDeleteAgentArtifact,
  useRenameAgentArtifact,
  useUpdateAgentArtifactContent,
} from "@/hooks/useAgentArtifacts"
import {
  clearArtifactViewerRequest,
  requestArtifactWorkspaceMode,
  selectedArtifactViewerId,
  selectedArtifactWorkspaceMode,
} from "@/hooks/useArtifactViewer"
import { useImageViewerHandler } from "@/hooks/useImageViewerHandler"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads } from "@/hooks/useThreads"
import { track } from "@/lib/analytics"
import {
  downloadBlob,
  filenameWithExtension,
  markdownToPdfBlob,
} from "@/lib/artifactDownloads"
import { cn } from "@/lib/utils"

type ArtifactFilter =
  | "all"
  | "markdown"
  | "attachment"
  | "image_generation"
  | "bookmark"
type ViewMode = "preview" | "edit"
type SavedItem = { id: string; artifact: AgentArtifact; timestamp: number }
type WorkspaceScreen = "browser" | "viewer"
type ArtifactTreeNode =
  | {
      type: "folder"
      id: string
      name: string
      path: string
      count: number
      children: ArtifactTreeNode[]
    }
  | { type: "file"; id: string; item: SavedItem }

const filterOptions: Array<{ id: ArtifactFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "markdown", label: "Docs" },
  { id: "attachment", label: "Attachments" },
  { id: "image_generation", label: "Images" },
  { id: "bookmark", label: "Bookmarks" },
]

const flatArtifactFilters = new Set<ArtifactFilter>([
  "all",
  "attachment",
  "image_generation",
])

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

const imageFileTypes = new Set(["png", "jpg", "jpeg", "webp", "gif"])

const artifactExtension = (artifact: AgentArtifact) => {
  const source = artifact.originalFilename || artifact.path || artifact.title
  const match = source.toLowerCase().match(/\.([a-z0-9]+)(?:[?#].*)?$/)
  return match?.[1] ?? ""
}

const isBookmarkArtifact = (artifact: AgentArtifact) =>
  artifact.artifactType === "bookmark" || artifact.fileType === "bookmark"

const isImageArtifact = (artifact: AgentArtifact) =>
  artifact.artifactType === "image_generation" ||
  artifact.contentType.toLowerCase().startsWith("image/") ||
  imageFileTypes.has(artifact.fileType.toLowerCase()) ||
  imageFileTypes.has(artifactExtension(artifact))

const isPdfArtifact = (artifact: AgentArtifact) =>
  artifact.contentType.toLowerCase().includes("application/pdf") ||
  artifact.fileType.toLowerCase() === "pdf" ||
  artifactExtension(artifact) === "pdf"

const canOpenSourceMemory = (artifact: AgentArtifact) =>
  !!artifact.sourcePairID &&
  (artifact.artifactType === "attachment" || isImageArtifact(artifact))

const getArtifactPreviewURL = (artifact: AgentArtifact) =>
  artifact.previewURL || artifact.downloadURL || artifact.fileURL

const getArtifactOpenURL = (artifact: AgentArtifact) =>
  artifact.downloadURL || artifact.fileURL || artifact.previewURL

const shouldShowLineCount = (artifact: AgentArtifact) =>
  !isBookmarkArtifact(artifact) &&
  (artifact.editable ||
    artifact.artifactType === "markdown" ||
    artifact.fileType === "markdown")

const canReadArtifactContent = (artifact: AgentArtifact) =>
  artifact.editable ||
  artifact.artifactType === "markdown" ||
  artifact.fileType === "markdown"

const getArtifactIcon = (artifact: AgentArtifact) => {
  if (artifact.artifactType === "bookmark" || artifact.fileType === "bookmark")
    return BookmarkCheck
  if (isImageArtifact(artifact)) return FileImage
  if (artifact.fileType === "markdown") return FileText
  return File
}

const getArtifactKindLabel = (artifact: AgentArtifact) => {
  if (artifact.artifactType === "bookmark" || artifact.fileType === "bookmark")
    return "Bookmark"
  if (artifact.artifactType === "image_generation") return "Generated image"
  if (isImageArtifact(artifact)) return "Image"
  if (isPdfArtifact(artifact)) return "PDF"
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

const metadataString = (
  artifact: AgentArtifact,
  key: string
): string | undefined => {
  const value = artifact.metadata?.[key]
  return typeof value === "string" ? value : undefined
}

const getBookmarkTitle = (artifact: AgentArtifact) =>
  truncateText(
    metadataString(artifact, "userMessage") ||
      metadataString(artifact, "assistantMessage") ||
      artifact.title,
    64
  ) || "Saved conversation"

const getBookmarkPreview = (artifact: AgentArtifact) =>
  truncateText(
    metadataString(artifact, "assistantMessage") ||
      metadataString(artifact, "userMessage") ||
      artifact.path,
    180
  )

const safePathForCreate = (path: string) => {
  const trimmed = path.trim()
  if (!trimmed) return ""
  return trimmed.toLowerCase().endsWith(".md") ? trimmed : `${trimmed}.md`
}

const artifactDisplayPath = (artifact: AgentArtifact) =>
  artifact.path || artifact.originalFilename || artifact.title || "Untitled"

const buildArtifactTree = (
  items: SavedItem[],
  hiddenRootSegment = ""
): ArtifactTreeNode[] => {
  const normalizedHiddenRootSegment = hiddenRootSegment.toLowerCase()
  const root: ArtifactTreeNode & { type: "folder" } = {
    type: "folder",
    id: "root",
    name: "",
    path: "",
    count: 0,
    children: [],
  }

  const folders = new Map<string, ArtifactTreeNode & { type: "folder" }>([
    ["", root],
  ])

  const ensureFolder = (
    parent: ArtifactTreeNode & { type: "folder" },
    name: string
  ) => {
    const path = parent.path ? `${parent.path}/${name}` : name
    const existing = folders.get(path)
    if (existing) return existing

    const folder: ArtifactTreeNode & { type: "folder" } = {
      type: "folder",
      id: `folder:${path}`,
      name,
      path,
      count: 0,
      children: [],
    }
    folders.set(path, folder)
    parent.children.push(folder)
    return folder
  }

  for (const item of items) {
    const parts = artifactDisplayPath(item.artifact)
      .split("/")
      .map((part) => part.trim())
      .filter(Boolean)
    if (
      normalizedHiddenRootSegment &&
      parts[0]?.toLowerCase() === normalizedHiddenRootSegment
    ) {
      parts.shift()
    }
    let parent = root
    for (const folderName of parts.slice(0, -1)) {
      parent = ensureFolder(parent, folderName)
      parent.count += 1
    }
    root.count += 1
    parent.children.push({ type: "file", id: item.id, item })
  }

  const sortChildren = (nodes: ArtifactTreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === "folder" ? -1 : 1
      if (a.type === "folder" && b.type === "folder") {
        return a.name.localeCompare(b.name)
      }
      if (a.type === "file" && b.type === "file") {
        return b.item.timestamp - a.item.timestamp
      }
      return 0
    })

    for (const node of nodes) {
      if (node.type === "folder") sortChildren(node.children)
    }
  }

  sortChildren(root.children)
  return root.children
}

export const ArtifactsWorkspace: Component<{
  context?: "modal" | "sidebar"
  variant?: "workspace" | "reader"
  onOpenWorkspace?: () => void
}> = (props) => {
  const { activeThreadId, sessions } = useThreads()
  const modal = useModal()
  const { viewMemoryBySourcePairID, isSourcePairLoading } = useMemoryViewer()
  const agentId = () => activeThreadId() ?? "main"
  const threadTitle = () => {
    const activeId = activeThreadId()
    if (!activeId) return "Main Agent"
    return (
      sessions().find((session) => session.id === activeId)?.title || "Agent"
    )
  }

  const [selectedArtifactId, setSelectedArtifactId] = createSignal<
    string | null
  >(null)
  const [searchQuery, setSearchQuery] = createSignal("")
  const [filter, setFilter] = createSignal<ArtifactFilter>("all")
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
  const [handledInitialTarget, setHandledInitialTarget] = createSignal("")
  const [draftSourceArtifactId, setDraftSourceArtifactId] = createSignal<
    string | null
  >(null)
  const [draftSourceSignature, setDraftSourceSignature] = createSignal("")
  const [lastSavedDraftSignature, setLastSavedDraftSignature] = createSignal("")
  const [downloadMenuArtifactId, setDownloadMenuArtifactId] = createSignal<
    string | null
  >(null)
  const [isWideViewport, setIsWideViewport] = createSignal(
    typeof window === "undefined"
      ? true
      : window.matchMedia("(min-width: 768px)").matches
  )
  const [workspaceScreen, setWorkspaceScreen] =
    createSignal<WorkspaceScreen>("browser")
  const [expandedFolders, setExpandedFolders] = createSignal<
    Record<string, boolean>
  >({})
  const [listScrollTops, setListScrollTops] = createSignal<
    Record<string, number>
  >({})
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let listScrollRef: HTMLDivElement | undefined

  const usesTreeView = () => !flatArtifactFilters.has(filter())
  const artifactListFilters = (): AgentArtifactListFilters => {
    switch (filter()) {
      case "markdown":
        return { fileType: "markdown" }
      case "attachment":
        return { artifactType: "attachment" }
      case "image_generation":
        return { artifactType: "image_generation" }
      case "bookmark":
        return { artifactType: "bookmark" }
      case "all":
        return {}
    }
  }
  const artifactPageSize = () => (usesTreeView() ? 100 : 10)
  const artifactsQuery = useAgentArtifactsInfinite(
    agentId,
    artifactListFilters,
    artifactPageSize
  )
  const loadedArtifacts = createMemo(() =>
    artifactsQuery.isPending
      ? []
      : (artifactsQuery.data?.pages.flatMap((page) => page.items) ?? [])
  )
  const selectedArtifactFromList = createMemo(() => {
    const artifacts = loadedArtifacts()
    const id = selectedArtifactId()
    return artifacts.find((artifact) => artifact.id === id) ?? null
  })
  const readQuery = useAgentArtifactRead(agentId, selectedArtifactId, () => {
    const id = selectedArtifactId()
    if (!id) return false
    const artifact = selectedArtifactFromList()
    if (!artifact) return true
    return canReadArtifactContent(artifact)
  })
  const selectedArtifact = createMemo(() => {
    const listArtifact = selectedArtifactFromList()
    if (listArtifact) return listArtifact
    const read = readQuery.data
    return read?.artifact.id === selectedArtifactId() ? read.artifact : null
  })
  const hasSelectedItem = createMemo(() => !!selectedArtifact())
  const isReaderMode = () => props.variant === "reader"
  const usesSinglePaneFlow = () =>
    props.context === "sidebar" || isReaderMode() || !isWideViewport()
  const shouldAutoSelectFirstItem = createMemo(() => !usesSinglePaneFlow())
  const createArtifact = useCreateAgentArtifact()
  const updateContent = useUpdateAgentArtifactContent()
  const renameArtifact = useRenameAgentArtifact()
  const deleteArtifact = useDeleteAgentArtifact()

  const listScrollKey = () =>
    `${agentId()}::${filter()}::${searchQuery().trim()}`

  const currentListScrollTop = () => listScrollTops()[listScrollKey()] ?? 0

  const rememberListScroll = () => {
    const scrollTop = listScrollRef?.scrollTop ?? currentListScrollTop()
    const key = listScrollKey()
    setListScrollTops((current) => {
      if (current[key] === scrollTop) return current
      return { ...current, [key]: scrollTop }
    })
    return scrollTop
  }

  const restoreListScroll = (scrollTop: number) => {
    if (!listScrollRef) return
    listScrollRef.scrollTop = scrollTop
  }

  const scheduleListScrollRestore = (scrollTop = currentListScrollTop()) => {
    if (typeof window === "undefined") {
      restoreListScroll(scrollTop)
      return
    }

    window.queueMicrotask(() => restoreListScroll(scrollTop))
    window.requestAnimationFrame(() => restoreListScroll(scrollTop))
  }

  const preserveListScroll = (callback: () => void) => {
    const scrollTop = rememberListScroll()
    callback()
    scheduleListScrollRestore(scrollTop)
  }

  const selectArtifact = (artifact: AgentArtifact, shouldTrack = true) => {
    preserveListScroll(() => {
      if (shouldTrack) {
        track("artifacts", { action: "select", type: artifact.artifactType })
        clearArtifactViewerRequest()
      }
      setSelectedArtifactId(artifact.id)
      setConfirmDeleteId(null)
      setViewMode("preview")
      if (usesSinglePaneFlow()) {
        setWorkspaceScreen("viewer")
      }
    })
  }

  const selectSavedItem = (item: SavedItem, shouldTrack = true) => {
    selectArtifact(item.artifact, shouldTrack)
  }

  const artifactMatchesFilter = (artifact: AgentArtifact) => {
    switch (filter()) {
      case "all":
        return true
      case "markdown":
        return artifact.fileType === "markdown"
      case "attachment":
        return artifact.artifactType === filter()
      case "image_generation":
        return isImageArtifact(artifact)
      case "bookmark":
        return isBookmarkArtifact(artifact)
    }
  }

  const filteredItems = createMemo<SavedItem[]>(() => {
    const query = searchQuery().trim().toLowerCase()
    const items: SavedItem[] = []

    for (const artifact of loadedArtifacts()) {
      if (!artifactMatchesFilter(artifact)) continue
      const bookmarkPreview = isBookmarkArtifact(artifact)
        ? getBookmarkPreview(artifact)
        : ""
      if (
        query &&
        !artifact.title.toLowerCase().includes(query) &&
        !artifact.path.toLowerCase().includes(query) &&
        !artifact.fileType.toLowerCase().includes(query) &&
        !getArtifactKindLabel(artifact).toLowerCase().includes(query) &&
        !bookmarkPreview.toLowerCase().includes(query)
      ) {
        continue
      }
      items.push({
        id: artifact.id,
        artifact,
        timestamp: timestampValue(artifact.updatedAt || artifact.createdAt),
      })
    }

    return items.sort((a, b) => b.timestamp - a.timestamp)
  })
  const hiddenTreeRootSegment = () => {
    switch (filter()) {
      case "markdown":
        return "docs"
      case "bookmark":
        return "bookmarks"
      default:
        return ""
    }
  }
  const artifactTree = createMemo(() =>
    buildArtifactTree(filteredItems(), hiddenTreeRootSegment())
  )

  const listIsLoading = () =>
    filteredItems().length === 0 && artifactsQuery.isLoading
  const listHasError = () => artifactsQuery.error
  const listIsFetchingMore = () => artifactsQuery.isFetchingNextPage
  const listHasNextPage = () => !!artifactsQuery.hasNextPage
  const folderIsExpanded = (path: string) =>
    !!searchQuery().trim() || expandedFolders()[path] === true
  const toggleFolder = (path: string) => {
    setExpandedFolders((current) => ({
      ...current,
      [path]: !current[path],
    }))
  }
  const fetchNextArtifactsPage = () => {
    if (!listHasNextPage() || artifactsQuery.isFetchingNextPage) return
    void artifactsQuery.fetchNextPage()
  }
  const handleListScroll = () => {
    rememberListScroll()
    if (usesTreeView()) return
    const element = listScrollRef
    if (!element) return
    const distanceFromBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight
    if (distanceFromBottom < 240) fetchNextArtifactsPage()
  }

  createEffect(() => {
    if (typeof window === "undefined") return
    const mediaQuery = window.matchMedia("(min-width: 768px)")
    const handleChange = () => setIsWideViewport(mediaQuery.matches)
    handleChange()
    mediaQuery.addEventListener("change", handleChange)
    onCleanup(() => mediaQuery.removeEventListener("change", handleChange))
  })

  createEffect(
    on(
      () => [workspaceScreen(), listScrollKey()] as const,
      ([screen]) => {
        if (screen === "browser") scheduleListScrollRestore()
      }
    )
  )

  createEffect(() => {
    if (usesTreeView()) {
      fetchNextArtifactsPage()
      return
    }

    const element = listScrollRef
    if (!element || filteredItems().length === 0) return
    if (element.scrollHeight <= element.clientHeight + 80) {
      fetchNextArtifactsPage()
    }
  })

  createEffect(() => {
    const initialTarget =
      modal.getModalState(ModalId.artifacts)?.initialTabId ?? ""
    if (!initialTarget || initialTarget === handledInitialTarget()) return

    setHandledInitialTarget(initialTarget)

    if (initialTarget === "library" || initialTarget === "bookmarks") {
      setFilter("bookmark")
      setWorkspaceScreen("browser")
      return
    }

    if (initialTarget === "artifacts") {
      setFilter("all")
      setWorkspaceScreen("browser")
      return
    }

    if (initialTarget.startsWith("artifact:")) {
      const artifactId = initialTarget.slice("artifact:".length)
      setFilter("all")
      if (artifactId) {
        setSelectedArtifactId(artifactId)
        setViewMode("preview")
        setWorkspaceScreen("viewer")
      }
      return
    }

    setFilter("all")
  })

  createEffect(() => {
    const requestedMode = selectedArtifactWorkspaceMode()
    if (requestedMode) {
      setFilter(requestedMode === "bookmarks" ? "bookmark" : "all")
      setWorkspaceScreen("browser")
      requestArtifactWorkspaceMode(null)
    }
  })

  createEffect(() => {
    const requestedId = selectedArtifactViewerId()
    if (!requestedId) return
    setFilter("all")
    setSelectedArtifactId(requestedId)
    setViewMode("preview")
    setWorkspaceScreen("viewer")
  })

  createEffect(() => {
    const items = filteredItems()
    const selectedKey = selectedArtifactId() ?? ""
    const requestedId = selectedArtifactViewerId()
    if (requestedId) {
      if (readQuery.data?.artifact.id === requestedId) {
        clearArtifactViewerRequest()
        return
      }

      const requestedItemIsVisible = items.some(
        (item) => item.id === requestedId
      )
      if (!requestedItemIsVisible) {
        return
      }
      if (selectedArtifactId() !== requestedId) {
        setSelectedArtifactId(requestedId)
      }
      setWorkspaceScreen("viewer")
      clearArtifactViewerRequest()
      return
    }

    if (items.length === 0) {
      if (!listIsLoading()) {
        setSelectedArtifactId(null)
      }
      return
    }

    const selectionIsVisible =
      !!selectedKey && items.some((item) => item.id === selectedKey)
    if (selectionIsVisible) return

    if (
      selectedKey &&
      (readQuery.isLoading ||
        readQuery.isFetching ||
        readQuery.error ||
        readQuery.data?.artifact.id === selectedKey)
    ) {
      return
    }

    if (!shouldAutoSelectFirstItem()) {
      if (selectedKey) {
        setSelectedArtifactId(null)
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
    if (!canReadArtifactContent(artifact)) {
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

  const artifactDownloadName = (artifact: AgentArtifact) =>
    artifact.originalFilename || artifact.path || artifact.title || "artifact"

  const handleDownloadMarkdown = (artifact: AgentArtifact) => {
    downloadBlob(
      new Blob([draftContent()], { type: "text/markdown;charset=utf-8" }),
      filenameWithExtension(artifactDownloadName(artifact), "md")
    )
    track("artifacts", {
      action: "download_markdown",
      type: artifact.artifactType,
    })
  }

  const handleDownloadPdf = (artifact: AgentArtifact) => {
    downloadBlob(
      markdownToPdfBlob(draftContent(), artifact.title || artifact.path),
      filenameWithExtension(artifactDownloadName(artifact), "pdf")
    )
    track("artifacts", { action: "download_pdf", type: artifact.artifactType })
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
    setFilter("all")
    setShowCreateForm(false)
    setCreatePath("")
    setCreateTitle("")
    setCreateContent("")
    setViewMode("edit")
    setWorkspaceScreen("viewer")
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

  const openDownload = (artifact: AgentArtifact) => {
    const url = getArtifactOpenURL(artifact)
    if (!url) return
    window.open(url, "_blank", "noopener,noreferrer")
    track("artifacts", {
      action: "open_download",
      type: artifact.artifactType,
    })
  }

  const openSourceMemory = (artifact: AgentArtifact) => {
    if (!canOpenSourceMemory(artifact)) return
    track("artifacts", {
      action: "open_source_memory",
      type: artifact.artifactType,
    })
    void viewMemoryBySourcePairID(artifact.sourcePairID)
  }

  const browserPane = (className = "") => (
    <aside
      class={cn(
        "flex min-h-0 flex-col overflow-hidden border-border",
        className
      )}
    >
      <div class="space-y-3 border-b border-border p-3">
        <div class="flex items-center justify-between gap-3">
          <div class="min-w-0">
            <p class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              Workspace
            </p>
            <p class="truncate text-base font-serif font-bold text-foreground">
              {threadTitle()}
            </p>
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
          <Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground z-10" />
          <Input
            value={searchQuery()}
            onInput={(event) => setSearchQuery(event.currentTarget.value)}
            placeholder="Search artifacts..."
            class={cn(
              "h-10 pl-10 pr-3 rounded-lg text-sm text-foreground font-medium",
              "bg-muted border border-border shadow-inner",
              "placeholder:text-muted-foreground/70",
              "focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary",
              "transition-all"
            )}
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
            onInput={(event) => setCreateContent(event.currentTarget.value)}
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

      <div
        ref={(el) => {
          listScrollRef = el
          scheduleListScrollRestore()
        }}
        onScroll={handleListScroll}
        class="min-h-0 flex-1 overflow-auto p-2"
      >
        <Show when={listHasError()}>
          <div class="mb-2 rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
            <div class="flex items-center justify-between gap-2">
              <span>Some saved items did not load.</span>
              <button
                type="button"
                class="inline-flex items-center gap-1 font-medium text-destructive hover:underline"
                onClick={() => {
                  artifactsQuery.refetch()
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
                Ask Ditto to create an artifact, upload Markdown, or bookmark a
                useful exchange.
              </p>
            </div>
          </Match>
          <Match when={true}>
            <>
              <Show
                when={usesTreeView()}
                fallback={
                  <SavedItemFlatList
                    items={filteredItems()}
                    selectedId={selectedArtifactId()}
                    onSelect={selectSavedItem}
                  />
                }
              >
                <ArtifactTreeList
                  nodes={artifactTree()}
                  selectedId={selectedArtifactId()}
                  isExpanded={folderIsExpanded}
                  onToggle={toggleFolder}
                  onSelect={selectSavedItem}
                />
              </Show>
              <Show when={listIsFetchingMore()}>
                <div class="flex items-center justify-center gap-2 py-4 text-xs text-muted-foreground">
                  <Loader2 class="h-4 w-4 animate-spin" />
                  Loading more artifacts
                </div>
              </Show>
            </>
          </Match>
        </Switch>
      </div>
    </aside>
  )

  const viewerPane = (className = "") => (
    <section
      class={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
        className
      )}
    >
      <Show
        keyed
        when={selectedArtifact()}
        fallback={
          <Show
            when={selectedArtifactId()}
            fallback={
              <div class="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
                <SplitSquareHorizontal class="h-10 w-10 text-muted-foreground/50" />
                <p class="text-sm font-medium">Select a saved item</p>
                <p class="max-w-sm text-xs text-muted-foreground">
                  Artifacts and bookmarks live together here so search can span
                  generated files, attachments, and saved exchanges.
                </p>
              </div>
            }
          >
            <div class="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-muted-foreground">
              <Show
                when={readQuery.error}
                fallback={
                  <>
                    <Loader2 class="h-5 w-5 animate-spin" />
                    <p class="text-sm font-medium">Loading artifact</p>
                  </>
                }
              >
                <AlertCircle class="h-8 w-8 text-destructive" />
                <div>
                  <p class="text-sm font-medium text-foreground">
                    Artifact did not load
                  </p>
                  <p class="mt-1 max-w-sm text-xs">
                    Ditto opened the artifact viewer, but the artifact detail
                    request failed.
                  </p>
                </div>
              </Show>
            </div>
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
                      <Show when={usesSinglePaneFlow() && !isReaderMode()}>
                        <Button
                          size="icon"
                          variant="ghost"
                          class="mr-1 h-8 w-8 shrink-0"
                          onClick={() => setWorkspaceScreen("browser")}
                          aria-label="Back to artifact browser"
                        >
                          <ArrowLeft class="h-4 w-4" />
                        </Button>
                      </Show>
                      <ArtifactIcon class="h-4 w-4 text-blue-400" />
                      <span>{getArtifactKindLabel(artifact)}</span>
                      <span>rev {artifact.revision}</span>
                    </div>
                    <Show
                      when={isReaderMode()}
                      fallback={
                        <Show
                          when={artifact.editable}
                          fallback={
                            <div class="mt-2 min-w-0">
                              <h3 class="truncate text-lg font-bold">
                                {artifact.title || artifact.path}
                              </h3>
                              <p class="mt-1 truncate font-mono text-xs text-muted-foreground">
                                {artifact.path}
                              </p>
                            </div>
                          }
                        >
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
                            />
                            <Show
                              when={
                                props.context !== "sidebar" && isWideViewport()
                              }
                            >
                              <Input
                                value={draftPath()}
                                onInput={(event) =>
                                  setDraftPath(event.currentTarget.value)
                                }
                                class="h-9 font-mono text-xs"
                                aria-label="Artifact path"
                              />
                            </Show>
                          </div>
                        </Show>
                      }
                    >
                      <h3 class="mt-1 truncate text-sm font-semibold">
                        {artifact.title || artifact.path}
                      </h3>
                    </Show>
                  </div>

                  <div class="flex flex-wrap items-center gap-2">
                    <Show when={artifact.editable && !isReaderMode()}>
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
                          !isDirty() || isSaving() || selectedIsTruncated()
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
                      onClick={() =>
                        handleCopy(
                          artifact.editable ? draftContent() : artifact.path,
                          artifact.editable ? "Markdown" : "Path"
                        )
                      }
                      disabled={
                        artifact.editable &&
                        readQuery.isLoading &&
                        !draftContent()
                      }
                      aria-label={
                        artifact.editable
                          ? "Copy markdown text"
                          : "Copy artifact path"
                      }
                    >
                      <Copy class="h-4 w-4" />
                    </Button>
                    <Show when={artifact.editable && !isReaderMode()}>
                      <div class="relative">
                        <button
                          type="button"
                          class={cn(
                            buttonVariants({
                              size: "icon",
                              variant: "ghost",
                            }),
                            "h-8 w-8"
                          )}
                          disabled={
                            readQuery.isLoading || selectedIsTruncated()
                          }
                          aria-label="Download artifact"
                          aria-expanded={
                            downloadMenuArtifactId() === artifact.id
                          }
                          onClick={() => {
                            setDownloadMenuArtifactId((current) =>
                              current === artifact.id ? null : artifact.id
                            )
                          }}
                        >
                          <Download class="h-4 w-4" />
                        </button>
                        <Show when={downloadMenuArtifactId() === artifact.id}>
                          <div class="absolute right-0 top-full z-[80] mt-1 w-36 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md">
                            <button
                              type="button"
                              class="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none"
                              onClick={() => {
                                handleDownloadMarkdown(artifact)
                                setDownloadMenuArtifactId(null)
                              }}
                            >
                              <FileText class="h-4 w-4 text-muted-foreground" />
                              <span>Markdown</span>
                            </button>
                            <button
                              type="button"
                              class="flex h-9 w-full items-center gap-2 rounded-sm px-2 text-left text-sm hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none"
                              onClick={() => {
                                handleDownloadPdf(artifact)
                                setDownloadMenuArtifactId(null)
                              }}
                            >
                              <File class="h-4 w-4 text-muted-foreground" />
                              <span>PDF</span>
                            </button>
                          </div>
                        </Show>
                      </div>
                    </Show>
                    <Show when={getArtifactOpenURL(artifact)}>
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
                    <Show when={canOpenSourceMemory(artifact)}>
                      <Button
                        size="sm"
                        variant="outline"
                        class="h-8 shrink-0"
                        onClick={() => openSourceMemory(artifact)}
                        disabled={isSourcePairLoading(artifact.sourcePairID)}
                      >
                        <Show
                          when={isSourcePairLoading(artifact.sourcePairID)}
                          fallback={<FileText class="h-4 w-4" />}
                        >
                          <Loader2 class="h-4 w-4 animate-spin" />
                        </Show>
                        <span>Source</span>
                      </Button>
                    </Show>
                    <Show when={!isReaderMode()}>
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
                    </Show>
                    <Show when={props.onOpenWorkspace && isReaderMode()}>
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
                  </div>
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
                  <Show when={shouldShowLineCount(artifact)}>
                    <span>{artifact.totalLines} lines</span>
                  </Show>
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
                  canEdit={
                    artifact.editable &&
                    !selectedIsTruncated() &&
                    !isReaderMode()
                  }
                  twoPane={!usesSinglePaneFlow()}
                  readerMode={isReaderMode()}
                />
              </div>
            </>
          )
        }}
      </Show>
    </section>
  )

  return (
    <div
      class={cn(
        "flex h-full min-h-0 flex-col overflow-hidden bg-background",
        props.context === "sidebar" && "border-t border-border"
      )}
    >
      <Show
        when={usesSinglePaneFlow()}
        fallback={
          <div class="flex h-full min-h-0 overflow-hidden bg-background">
            <Show when={!isReaderMode()}>
              {browserPane("w-[340px] flex-none shrink-0 border-r")}
            </Show>
            {viewerPane(
              !hasSelectedItem() && !isReaderMode() ? "hidden md:flex" : ""
            )}
          </div>
        }
      >
        <div class="flex h-full min-h-0 overflow-hidden bg-background">
          <Show
            when={isReaderMode() || workspaceScreen() === "viewer"}
            fallback={browserPane("flex-1")}
          >
            {viewerPane("flex-1")}
          </Show>
        </div>
      </Show>
    </div>
  )
}
const ArtifactsModal: Component = () => {
  const { activeThreadId, setActiveThreadId, sessions } = useThreads()
  const threadTitle = () => {
    const activeId = activeThreadId()
    if (!activeId) return "Main Agent"
    return (
      sessions().find((session) => session.id === activeId)?.title || "Agent"
    )
  }
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = createSignal(false)

  const switchWorkspace = (threadId: string | null) => {
    setActiveThreadId(threadId)
    setWorkspaceMenuOpen(false)
    track("artifacts", { action: "switch_workspace" })
  }

  const headerRight = (
    <div class="relative hidden sm:block">
      <button
        type="button"
        class="flex max-w-[260px] items-center gap-2 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label="Switch artifact workspace"
        aria-expanded={workspaceMenuOpen()}
        onClick={() => setWorkspaceMenuOpen((open) => !open)}
      >
        <FolderOpen class="h-4 w-4 shrink-0 text-blue-400" />
        <span class="min-w-0 truncate">{threadTitle()}</span>
        <ChevronDown class="h-3.5 w-3.5 shrink-0" />
      </button>
      <Show when={workspaceMenuOpen()}>
        <div class="absolute right-0 top-full z-[80] mt-2 max-h-[min(70vh,34rem)] w-72 overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md">
          <button
            type="button"
            onClick={() => switchWorkspace(null)}
            class="flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none"
          >
            <Check
              class={cn(
                "h-4 w-4",
                activeThreadId() === null ? "opacity-100" : "opacity-0"
              )}
            />
            <span class="min-w-0 truncate text-sm">All conversations</span>
          </button>
          <For each={sessions()}>
            {(session) => (
              <button
                type="button"
                onClick={() => switchWorkspace(session.id)}
                class="flex h-8 w-full items-center gap-2 rounded-sm px-2 text-left hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground focus-visible:outline-none"
              >
                <Check
                  class={cn(
                    "h-4 w-4",
                    activeThreadId() === session.id
                      ? "opacity-100"
                      : "opacity-0"
                  )}
                />
                <span class="min-w-0 truncate text-sm">
                  {session.title || "Agent"}
                </span>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  )

  return (
    <Modal
      id={ModalId.artifacts}
      title="Artifacts"
      icon={<Briefcase class="h-5 w-5 text-blue-400" />}
      headerRightContent={headerRight}
      initialSize={{ width: 1120, height: 760 }}
      fullScreen={true}
      mobileDock="top"
      mobileDockSize="50dvh"
      mobileDockBreakpoint="(max-width: 900px)"
      dockBackgroundInteractive={true}
      useGradientTitle={false}
    >
      <ArtifactsWorkspace context="modal" variant="workspace" />
    </Modal>
  )
}

const SavedItemFlatList: Component<{
  items: SavedItem[]
  selectedId: string | null
  onSelect: (item: SavedItem) => void
}> = (props) => (
  <div class="space-y-1">
    <For each={props.items}>
      {(item) => (
        <SavedItemListItem
          item={item}
          selected={props.selectedId === item.id}
          onSelect={() => props.onSelect(item)}
        />
      )}
    </For>
  </div>
)

const ArtifactTreeList: Component<{
  nodes: ArtifactTreeNode[]
  selectedId: string | null
  depth?: number
  isExpanded: (path: string) => boolean
  onToggle: (path: string) => void
  onSelect: (item: SavedItem) => void
}> = (props) => {
  const depth = () => props.depth ?? 0

  return (
    <div class="space-y-1">
      <For each={props.nodes}>
        {(node) => (
          <Show
            when={node.type === "folder"}
            fallback={
              <SavedItemListItem
                item={
                  (node as Extract<ArtifactTreeNode, { type: "file" }>).item
                }
                selected={
                  props.selectedId ===
                  (node as Extract<ArtifactTreeNode, { type: "file" }>).id
                }
                indent={depth()}
                onSelect={() =>
                  props.onSelect(
                    (node as Extract<ArtifactTreeNode, { type: "file" }>).item
                  )
                }
              />
            }
          >
            {(() => {
              const folder = node as Extract<
                ArtifactTreeNode,
                { type: "folder" }
              >
              const expanded = () => props.isExpanded(folder.path)
              return (
                <div>
                  <button
                    type="button"
                    class="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm font-medium text-foreground transition-colors hover:bg-muted/50"
                    style={{
                      "padding-left": `${0.5 + depth() * 0.75}rem`,
                    }}
                    aria-expanded={expanded()}
                    onClick={() => props.onToggle(folder.path)}
                  >
                    <Show
                      when={expanded()}
                      fallback={
                        <ChevronRight class="h-4 w-4 shrink-0 text-muted-foreground" />
                      }
                    >
                      <ChevronDown class="h-4 w-4 shrink-0 text-muted-foreground" />
                    </Show>
                    <Show
                      when={expanded()}
                      fallback={
                        <Folder class="h-4 w-4 shrink-0 text-blue-400" />
                      }
                    >
                      <FolderOpen class="h-4 w-4 shrink-0 text-blue-400" />
                    </Show>
                    <span class="min-w-0 flex-1 truncate">{folder.name}</span>
                    <span class="text-xs font-normal text-muted-foreground">
                      {folder.count}
                    </span>
                  </button>
                  <Show when={expanded()}>
                    <ArtifactTreeList
                      nodes={folder.children}
                      selectedId={props.selectedId}
                      depth={depth() + 1}
                      isExpanded={props.isExpanded}
                      onToggle={props.onToggle}
                      onSelect={props.onSelect}
                    />
                  </Show>
                </div>
              )
            })()}
          </Show>
        )}
      </For>
    </div>
  )
}

const SavedItemListItem: Component<{
  item: SavedItem
  selected: boolean
  indent?: number
  onSelect: () => void
}> = (props) => {
  const artifact = () => props.item.artifact
  const ItemIcon = () => {
    return getArtifactIcon(artifact())
  }
  const isBookmark = () => isBookmarkArtifact(artifact())
  const imagePreviewURL = () =>
    isImageArtifact(artifact()) ? getArtifactPreviewURL(artifact()) : ""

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
      style={{ "padding-left": `${0.75 + (props.indent ?? 0) * 0.75}rem` }}
    >
      <div
        class={cn("flex items-start gap-3", imagePreviewURL() && "min-h-20")}
      >
        <Show
          when={imagePreviewURL()}
          fallback={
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
          }
        >
          {(url) => (
            <div class="h-20 w-24 shrink-0 overflow-hidden rounded-md border border-border bg-muted/30">
              <img
                src={url()}
                alt=""
                loading="lazy"
                class="h-full w-full object-cover"
              />
            </div>
          )}
        </Show>
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-medium">
            <Show when={isBookmark()} fallback={artifact().title}>
              {getBookmarkTitle(artifact())}
            </Show>
          </p>
          <div class="mt-1.5 flex flex-wrap gap-2 text-[11px] text-muted-foreground">
            <span>{getArtifactKindLabel(artifact())}</span>
            <Show when={shouldShowLineCount(artifact())}>
              <span>{artifact().totalLines} lines</span>
            </Show>
            <span>{formatTimestamp(artifact().updatedAt)}</span>
          </div>
        </div>
      </div>
    </button>
  )
}

const BookmarkArtifactBody: Component<{ artifact: AgentArtifact }> = (
  props
) => {
  const userMessage = () => metadataString(props.artifact, "userMessage")
  const assistantMessage = () =>
    metadataString(props.artifact, "assistantMessage")

  return (
    <div class="h-full min-h-0 overflow-auto bg-muted/10 p-5">
      <div class="mx-auto max-w-3xl space-y-4 lg:max-w-none">
        <Show when={userMessage()}>
          <section class="rounded-md border border-border bg-card p-5">
            <div class="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-blue-300">
              <div class="h-px w-8 bg-blue-400/50" />
              You
            </div>
            <MarkdownRenderer class="artifact-markdown-preview">
              {userMessage()!}
            </MarkdownRenderer>
          </section>
        </Show>

        <Show when={assistantMessage()}>
          <section class="rounded-md border border-border bg-card p-5">
            <div class="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <div class="h-px w-8 bg-muted-foreground/40" />
              Ditto
            </div>
            <MarkdownRenderer class="artifact-markdown-preview">
              {assistantMessage()!}
            </MarkdownRenderer>
          </section>
        </Show>

        <Show when={!userMessage() && !assistantMessage()}>
          <div class="flex min-h-[260px] flex-col items-center justify-center gap-3 rounded-md border border-border bg-card p-8 text-center">
            <BookmarkCheck class="h-10 w-10 text-muted-foreground/50" />
            <p class="text-sm font-medium">Bookmark metadata unavailable</p>
            <p class="max-w-sm text-xs text-muted-foreground">
              Ditto saved this exchange as a bookmark artifact, but the
              conversation preview was not included in the artifact metadata.
            </p>
          </div>
        </Show>
      </div>
    </div>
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
  const { handleImageClick } = useImageViewerHandler()
  const previewURL = () => getArtifactPreviewURL(props.artifact)
  const openURL = () => getArtifactOpenURL(props.artifact)
  const filename = () =>
    props.artifact.originalFilename ||
    props.artifact.title ||
    props.artifact.path ||
    "Artifact"

  return (
    <Switch>
      <Match when={isBookmarkArtifact(props.artifact)}>
        <BookmarkArtifactBody artifact={props.artifact} />
      </Match>
      <Match
        when={
          (props.artifact.editable ||
            props.artifact.artifactType === "markdown" ||
            props.artifact.fileType === "markdown") &&
          props.readLoading
        }
      >
        <div class="flex h-full min-h-[360px] items-center justify-center gap-3 text-sm text-muted-foreground">
          <Loader2 class="h-5 w-5 animate-spin" />
          Loading artifact content
        </div>
      </Match>
      <Match
        when={
          (props.artifact.editable ||
            props.artifact.artifactType === "markdown" ||
            props.artifact.fileType === "markdown") &&
          props.readError
        }
      >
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
      <Match
        when={
          props.artifact.editable ||
          props.artifact.artifactType === "markdown" ||
          props.artifact.fileType === "markdown"
        }
      >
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
          <div
            class={cn(
              "grid h-full min-h-0 grid-rows-[minmax(0,1fr)]",
              props.twoPane &&
                "lg:grid-cols-[minmax(0,1fr)_minmax(360px,0.9fr)] lg:grid-rows-[minmax(0,1fr)]"
            )}
          >
            <div
              class={cn(
                "min-h-0 border-b border-border bg-card",
                props.twoPane && "lg:border-b-0 lg:border-r"
              )}
            >
              <Textarea
                value={props.content}
                onInput={(event) => props.setContent(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (
                    event.key.toLowerCase() === "s" &&
                    (event.metaKey || event.ctrlKey)
                  ) {
                    event.preventDefault()
                    void props.onSave()
                  }
                }}
                disabled={!props.canEdit}
                spellcheck={true}
                aria-label="Markdown artifact content"
                class="h-full min-h-[320px] resize-none rounded-none border-0 bg-card p-4 font-mono text-sm leading-6 shadow-none focus-visible:ring-0"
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
        </Show>
      </Match>
      <Match when={isImageArtifact(props.artifact) && previewURL()}>
        <div class="flex h-full min-h-0 flex-col bg-muted/10">
          <div class="min-h-0 flex-1 overflow-auto p-3 sm:p-5">
            <button
              type="button"
              class="mx-auto flex min-h-full w-full max-w-5xl items-center justify-center rounded-md border border-border bg-card/70 p-2 transition-colors hover:border-blue-400/60"
              onClick={() => handleImageClick(openURL() || previewURL())}
              aria-label="Open image viewer"
            >
              <img
                src={previewURL()}
                alt={filename()}
                class="max-h-[70dvh] w-auto max-w-full rounded object-contain"
                loading="lazy"
              />
            </button>
          </div>
          <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground sm:px-5">
            <span class="min-w-0 truncate">{filename()}</span>
            <div class="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                class="h-8"
                onClick={() => handleImageClick(openURL() || previewURL())}
              >
                <FileImage class="h-4 w-4" />
                View
              </Button>
              <Show when={openURL()}>
                <Button
                  size="sm"
                  variant="ghost"
                  class="h-8"
                  onClick={() =>
                    window.open(openURL(), "_blank", "noopener,noreferrer")
                  }
                >
                  <ExternalLink class="h-4 w-4" />
                  Open
                </Button>
              </Show>
            </div>
          </div>
        </div>
      </Match>
      <Match when={isPdfArtifact(props.artifact) && openURL()}>
        <div class="flex h-full min-h-0 flex-col bg-muted/10">
          <div class="min-h-0 flex-1 overflow-hidden bg-card">
            <iframe
              src={openURL()}
              title={filename()}
              class="h-full w-full border-0"
            />
          </div>
          <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground sm:px-5">
            <span class="min-w-0 truncate">{filename()}</span>
            <Button
              size="sm"
              variant="ghost"
              class="h-8"
              onClick={() =>
                window.open(openURL(), "_blank", "noopener,noreferrer")
              }
            >
              <ExternalLink class="h-4 w-4" />
              Open
            </Button>
          </div>
        </div>
      </Match>
      <Match when={openURL()}>
        <div class="flex h-full min-h-[360px] flex-col items-center justify-center gap-4 p-8 text-center">
          <FileImage class="h-12 w-12 text-blue-300" />
          <div>
            <p class="text-sm font-medium">{props.artifact.title}</p>
            <p class="mt-1 text-xs text-muted-foreground">
              {getArtifactKindLabel(props.artifact)} stored from this agent.
            </p>
          </div>
          <Button
            variant="outline"
            onClick={() =>
              window.open(openURL(), "_blank", "noopener,noreferrer")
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

export default ArtifactsModal
