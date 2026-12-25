import {
  Brain,
  FileText,
  Lightbulb,
  Search,
  Tag,
  X,
} from "@/components/shell/AppIcons"
import {
  createEffect,
  createSignal,
  Errored,
  For,
  lazy,
  Loading,
  Match,
  onCleanup,
  Show,
  Switch,
  untrack,
} from "solid-js"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { msg, T, useT, Var } from "@/i18n"
import { ThoughtTrainSeedItem } from "@/api/sessions"
import { isMainThread, sessionAgentId } from "@/components/threads/agentFolders"
import { isPlaceholderThreadTitle } from "@/lib/threadTitleDisplay"
import Modal from "@/components/modals/Modal"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { BrandIcon } from "@/components/shell/Brand"
import { Skeleton } from "@/components/ui/skeleton"
import { useComposeContext } from "@/contexts/ComposeContext"
import { ModalId, useModal } from "@/hooks/useModal"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import { useThreads } from "@/hooks/useThreads"
import { requestMainAgent } from "@/hooks/useHomeScreen"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import { useUnifiedMemorySearch } from "@/hooks/useUnifiedMemorySearch"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { getAPIBaseURL } from "@/firebaseConfig"
import { Subject } from "@/types/common"
import { moveFocusFromPressed } from "@/lib/restoreFocusIfDropped"
import { Memory } from "@/types/memory"
import { track } from "@/lib/analytics"
import {
  type AgentToolMode,
  AgentToolPicker,
} from "@/components/threads/AgentToolPicker"
import { AgentEmailSection } from "@/components/agents/AgentEmailSection"
import { AgentPublishSection } from "@/components/agents/AgentPublishSection"
import { AgentSharingSection } from "@/components/agents/AgentSharingSection"
import { PixelAvatarPicker } from "@/components/agents/PixelAvatarPicker"
import { storedPaperLook } from "@/components/shell/PaperAvatar"
import PixelAvatar, {
  type PixelColor,
  pixelLookFor,
  type PixelShape,
  storedPixelLook,
} from "@/components/shell/PixelAvatar"
import { updateChatAgent } from "@/api/chatAgents"
import {
  applyUpdatedChatAgentToCache,
  CHAT_AGENTS_QUERY_KEY,
} from "@/hooks/useChatAgents"
import { queryClient } from "@/lib/queryClient"
import { AgentModelField } from "@/components/threads/AgentModelField"
import {
  useAgentTools,
  useRequestCompanyMCPConnectionAccess,
} from "@/hooks/useAgentTools"
import { afterNextPaint } from "@/lib/deferredOpen"
import {
  buildOptimisticChatAgent,
  buildOptimisticSession,
  chatAgentFromCreatedSession,
  createOptimisticAgentId,
  discardOptimisticComposerDraft,
  insertOptimisticAgentInCache,
  migrateOptimisticComposerDraft,
  registerOptimisticAgentCreation,
  removeOptimisticAgentFromCache,
  replaceOptimisticAgentInCache,
} from "@/lib/optimisticAgentCreation"

import "./NewThreadModal.css"

const LazyAgentProjectsDialog = lazy(() =>
  import("@/components/agents/AgentProjectsDialog").then((module) => ({
    default: module.AgentProjectsDialog,
  }))
)
const LazyAgentSkillsDialog = lazy(() =>
  import("@/components/agents/AgentSkillsDialog").then((module) => ({
    default: module.AgentSkillsDialog,
  }))
)

type ThoughtTrainItemFromAPI = {
  id: number
  item_type: string
  reference_id: string
  label: string
  content?: string | null
}

type ThoughtTrainFromAPI = {
  id: number
  name: string
  items: ThoughtTrainItemFromAPI[]
}

export function NewThreadModal() {
  const t = useT()
  const modal = useModal()
  const { requestConfirmation } = useConfirmationDialog()
  const isAgentEditor = () =>
    modal.getModalState(ModalId.newThread)?.openingContext === "agent"
  const { focusMainInput } = useComposeContext()
  const {
    activeThreadId,
    createThread,
    updateThread,
    editingSession,
    setEditingSession,
    setActiveThreadId,
    sessions,
    sidebarAgents,
    registerThreadMetadata,
    unregisterThreadMetadata,
    captureThreadWriteScope,
  } = useThreads()
  const isEditingChat = () => {
    const session = editingSession()
    return !!session && !isMainThread(session)
  }
  // Defer non-critical memory prefetch until after the dialog's first paint so
  // clicking "New agent" spends zero time on subject query setup before paint.
  const [afterFirstPaint, setAfterFirstPaint] = createSignal(false)
  onCleanup(afterNextPaint(() => setAfterFirstPaint(true)))
  const initialEditingSession = untrack(() => editingSession())
  const [toolPermissionsOpen, setToolPermissionsOpen] = createSignal(
    Boolean(
      initialEditingSession &&
      isMainThread(initialEditingSession) &&
      (initialEditingSession.metadata?.allowed_tools?.length ?? 0) > 0
    )
  )
  // A new agent needs only a look, a name and a purpose. The rest waits behind
  // "More options"; an existing agent shows everything it is set up with.
  const [moreOptionsOpen, setMoreOptionsOpen] = createSignal(
    Boolean(initialEditingSession)
  )
  const topSubjectsResult = useTopSubjects({
    enabled: () => !isEditingChat() && afterFirstPaint(),
  })
  const search = useUnifiedMemorySearch()
  const auth = useAuth()
  const { user } = auth
  const activeKgID = useActiveGraphKgID()
  const isWidescreen = useMediaQuery("(min-width: 1280px)")
  // Defer tool discovery & MCP connection listing until the Tool permissions
  // disclosure is actually opened (or when editing an agent with custom tools).
  const agentToolsQuery = useAgentTools(
    () => !isEditingChat() && toolPermissionsOpen()
  )
  const requestMCPAccess = useRequestCompanyMCPConnectionAccess()
  const [requestingConnectionId, setRequestingConnectionId] = createSignal("")

  const requestConnectionAccess = async (connectionId: string) => {
    setRequestingConnectionId(connectionId)
    try {
      await requestMCPAccess.mutate(connectionId)
      toast.success(
        t(msg("Access request sent to your company owners and admins"))
      )
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t(msg("Request failed")))
    } finally {
      setRequestingConnectionId("")
    }
  }

  const [title, setTitle] = createSignal("")
  const [details, setDetails] = createSignal("")
  const [avatarColor, setAvatarColor] = createSignal<PixelColor>("sky")
  const [avatarShape, setAvatarShape] = createSignal<PixelShape>("round")
  const [avatarCustomized, setAvatarCustomized] = createSignal(false)
  // The look the editor loaded, so picking a different avatar and then
  // picking the original back is not an edit.
  const [loadedAvatar, setLoadedAvatar] = createSignal<{
    color: PixelColor
    shape: PixelShape
  }>({ color: "sky", shape: "round" })
  const avatarChanged = () =>
    avatarCustomized() &&
    (avatarColor() !== loadedAvatar().color ||
      avatarShape() !== loadedAvatar().shape)
  const [matchedAgentId, setMatchedAgentId] = createSignal<string | null>(null)
  const [subjects, setSubjects] = createSignal<ThoughtTrainSeedItem[]>([])
  const [memories, setMemories] = createSignal<ThoughtTrainSeedItem[]>([])
  const [notes, setNotes] = createSignal<ThoughtTrainSeedItem[]>([])
  const [isSaving, setIsSaving] = createSignal(false)
  const [searchTerm, setSearchTerm] = createSignal("")
  const [noteText, setNoteText] = createSignal("")
  const [isLoadingItems, setIsLoadingItems] = createSignal(false)
  const [contextError, setContextError] = createSignal(false)
  let contextGeneration = 0
  let editorScope: { uid?: string; kgID?: string } = {}
  onCleanup(() => contextGeneration++)
  const [toolMode, setToolMode] = createSignal<AgentToolMode>("all")
  const [selectedTools, setSelectedTools] = createSignal<string[]>([])
  const [capabilityDialog, setCapabilityDialog] = createSignal<
    "projects" | "skills" | null
  >(null)
  const [editorKgID, setEditorKgID] = createSignal<string | undefined>(
    undefined
  )
  // Track the thought_train_id for editing (to add/remove items via v4 API)
  const [thoughtTrainId, setThoughtTrainId] = createSignal<number | null>(null)
  // Track original item IDs for deletion
  const [originalItemIds, setOriginalItemIds] = createSignal<
    Map<string, number>
  >(new Map())

  const isEditing = () => !!editingSession()
  // What the editor opened with, so Save Changes is enabled only once the
  // person has changed something, and clearing a saved name is caught rather
  // than silently keeping the old one (DITTO-3726).
  const [savedFields, setSavedFields] = createSignal<{
    title: string
    details: string
    tools: string[]
  }>({ title: "", details: "", tools: [] })
  const currentTools = () => (toolMode() === "all" ? [] : selectedTools())
  const sameSet = (a: readonly string[], b: readonly string[]) => {
    if (a.length !== b.length) return false
    const set = new Set(a)
    return b.every((value) => set.has(value))
  }
  // A new agent needs a name too, but the empty form is not an error until the
  // person tries to create it.
  const [createWithoutName, setCreateWithoutName] = createSignal(false)
  const nameMissing = () =>
    title().trim() === "" &&
    (isEditing() ? savedFields().title !== "" : createWithoutName())
  const hasUnsavedEdits = () => {
    if (!isEditing()) return true
    const saved = savedFields()
    if (title().trim() !== saved.title) return true
    if (isEditingChat()) return false
    if (details() !== saved.details) return true
    if (!hasSharedContext() && noteText().trim() !== "") return true
    if (!sameSet(currentTools(), saved.tools)) return true
    if (avatarChanged()) return true
    const session = editingSession()
    if (thoughtTrainId() !== (session?.metadata?.thought_train_id ?? null))
      return true
    if (hasSharedContext()) return false
    return !sameSet(
      allItems().map((item) => item.referenceId),
      [...originalItemIds().keys()]
    )
  }
  const hasSharedContext = () => {
    const metadata = editingSession()?.metadata
    return (
      !!metadata?.thought_train_id &&
      typeof metadata.thought_train_owner_uid === "string" &&
      !!metadata.thought_train_owner_uid.trim() &&
      metadata.thought_train_owner_uid !== user()?.uid
    )
  }
  const allItems = () => [...subjects(), ...memories(), ...notes()]
  const hasSelected = () => subjects().length > 0 || memories().length > 0

  // Load existing data when editing. Key the effect on the session *id* (not the
  // object reference) so a background sessions() refetch — which produces a new
  // object with the same id — doesn't re-seed the title and clobber an
  // in-progress rename. We intentionally don't defer: the modal mounts fresh
  // with editingSession already set, so the first run must seed the title.
  createEffect(
    () => editingSession()?.id ?? null,
    () => {
      contextGeneration++
      const session = editingSession()
      editorScope = { uid: user()?.uid, kgID: activeKgID() }
      setEditorKgID(session?.kgID !== undefined ? session.kgID : activeKgID())
      setSubjects([])
      setMemories([])
      setNotes([])
      setThoughtTrainId(null)
      setOriginalItemIds(new Map())
      setIsLoadingItems(false)
      setContextError(false)
      setDetails(
        typeof session?.metadata?.description === "string"
          ? session.metadata.description
          : ""
      )
      // Always reset avatar editor state before any early return so a prior
      // main-agent pick never leaks into a subsequent child-chat rename.
      setAvatarColor("sky")
      setAvatarShape("round")
      setLoadedAvatar({ color: "sky", shape: "round" })
      setAvatarCustomized(false)
      setMatchedAgentId(null)
      setCapabilityDialog(null)
      setMoreOptionsOpen(!!session)
      if (!session) {
        // Reset for new agent
        setTitle("")
        setSubjects([])
        setMemories([])
        setNotes([])
        setThoughtTrainId(null)
        setOriginalItemIds(new Map())
        setToolMode("all")
        setSelectedTools([])
        setToolPermissionsOpen(false)
        return
      }

      // A thread still carrying a writer default ("New Thread") has no name
      // yet, so the rename field opens EMPTY rather than pre-filled with
      // internal text the user would have to select and delete first.
      const seededTitle = isPlaceholderThreadTitle(session.title)
        ? ""
        : session.title
      setTitle(seededTitle)
      setSavedFields({
        title: seededTitle.trim(),
        details:
          typeof session.metadata?.description === "string"
            ? session.metadata.description
            : "",
        tools: isMainThread(session)
          ? (session.metadata?.allowed_tools ?? [])
          : [],
      })
      // Child chats share their agent's configuration. Renaming one must
      // neither load nor rewrite the agent's context or tool allowlist.
      if (!isMainThread(session)) return
      const editingAgentId = sessionAgentId(session) || session.id
      const scopeKg = activeKgID() || ""
      const scopedAgents = (sidebarAgents?.() ?? []).filter(
        (candidate) => (candidate.kgId || "") === scopeKg
      )
      const isMainAlias =
        editingAgentId === "main" || editingAgentId.startsWith("main:")
      const isSyntheticId =
        editingAgentId === "other-apps" ||
        editingAgentId.startsWith("external:inference-") ||
        session.type === "external"
      const editingAgent = isSyntheticId
        ? undefined
        : scopedAgents.find(
            (candidate) =>
              candidate.id === editingAgentId ||
              candidate.mainThreadId === session.id ||
              (editingAgentId === "main" && candidate.kind === "main")
          )
      const hasLogoKey =
        typeof editingAgent?.metadata.logoKey === "string" &&
        editingAgent.metadata.logoKey.trim().length > 0
      const canCustomizeAvatar =
        !isSyntheticId && !hasLogoKey && (!!editingAgent || isMainAlias)
      setMatchedAgentId(
        canCustomizeAvatar ? (editingAgent?.id ?? editingAgentId) : null
      )
      const existingAvatarMeta =
        editingAgent?.metadata.avatar ?? session.metadata?.avatar
      const initialLook = pixelLookFor({
        id: editingAgent?.id ?? editingAgentId,
        kind:
          editingAgent?.kind ??
          (editingAgentId === "main" || editingAgentId.startsWith("main:")
            ? "main"
            : "chat"),
        name: editingAgent?.name ?? session.title,
        description:
          typeof session.metadata?.description === "string"
            ? session.metadata.description
            : "",
        paperLook: storedPaperLook(existingAvatarMeta),
        pixelLook: storedPixelLook(existingAvatarMeta),
      })
      setAvatarColor(initialLook.color)
      setLoadedAvatar({ color: initialLook.color, shape: initialLook.shape })
      setAvatarShape(initialLook.shape)
      const allowedTools = session.metadata?.allowed_tools ?? []
      setToolMode(allowedTools.length > 0 ? "custom" : "all")
      setSelectedTools(allowedTools)
      setToolPermissionsOpen(allowedTools.length > 0)
      const ttId = session.metadata?.thought_train_id
      if (ttId) {
        setThoughtTrainId(ttId)
        if (!hasSharedContext()) void loadThoughtTrainItems(ttId)
      }
    }
  )

  const loadThoughtTrainItems = async (trainId: number) => {
    const uid = user()?.uid
    if (!uid) return
    const generation = ++contextGeneration
    const kgID = activeKgID()
    const isCurrent = () =>
      generation === contextGeneration &&
      uid === user()?.uid &&
      kgID === activeKgID()
    setIsLoadingItems(true)
    setContextError(false)
    try {
      const res = await fetchWithDittoHeaders(
        `${getAPIBaseURL()}/api/v4/users/${uid}/thought-trains`
      )
      if (!res.ok) throw new Error("Agent context could not be loaded")
      const data = (await res.json()) as {
        thought_trains: ThoughtTrainFromAPI[]
      }
      const train = data.thought_trains?.find(
        (t: ThoughtTrainFromAPI) => t.id === trainId
      )
      if (!train?.items) throw new Error("Agent context is unavailable")
      if (!isCurrent()) return

      const newSubjects: ThoughtTrainSeedItem[] = []
      const newMemories: ThoughtTrainSeedItem[] = []
      const newNotes: ThoughtTrainSeedItem[] = []
      const idMap = new Map<string, number>()

      for (const item of train.items) {
        const seed: ThoughtTrainSeedItem = {
          type: item.item_type as "subject" | "memory" | "note",
          referenceId: item.reference_id,
          label: item.label,
          content: item.content ?? undefined,
        }
        idMap.set(item.reference_id, item.id)

        if (item.item_type === "subject") newSubjects.push(seed)
        else if (item.item_type === "memory") newMemories.push(seed)
        else if (item.item_type === "note") newNotes.push(seed)
      }

      setSubjects(newSubjects)
      setMemories(newMemories)
      setNotes(newNotes)
      setOriginalItemIds(idMap)
    } catch (e) {
      console.error("Failed to load thought train items:", e)
      if (isCurrent()) setContextError(true)
    } finally {
      if (isCurrent()) setIsLoadingItems(false)
    }
  }

  // Debounce search
  createEffect(searchTerm, (term) => {
    if (term.length < 2) {
      search.clear()
      return
    }
    const id = setTimeout(() => search.search(term), 300)
    return () => clearTimeout(id)
  })

  const hasUnsavedDraft = () => {
    if (isEditing()) {
      return hasUnsavedEdits() || (!isEditingChat() && noteText().trim() !== "")
    }
    return (
      title().trim() !== "" ||
      details().trim() !== "" ||
      noteText().trim() !== "" ||
      allItems().length > 0 ||
      avatarCustomized() ||
      toolMode() === "custom"
    )
  }

  let disposed = false
  let confirmingDiscard = false
  onCleanup(() => {
    disposed = true
  })

  const handleClose = () => {
    setAvatarCustomized(false)
    setCreateWithoutName(false)
    setMatchedAgentId(null)
    setCapabilityDialog(null)
    setEditorKgID(undefined)
    modal.createCloseHandler(ModalId.newThread)()
    setEditingSession(null)
  }

  const handleRequestClose = () => requestClose()
  /** Closes after any discard confirmation, then runs `afterClose`. */
  const requestClose = (afterClose?: () => void) => {
    if (isSaving() || confirmingDiscard) return
    if (!hasUnsavedDraft()) {
      handleClose()
      afterClose?.()
      return
    }
    const returnFocusTarget =
      typeof document !== "undefined" &&
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    confirmingDiscard = true
    void requestConfirmation({
      drawerPriority: true,
      title: t(msg("Discard unsaved changes?")),
      content: t(
        isEditingChat()
          ? msg("Your unsaved changes to this chat will be discarded.")
          : isAgentEditor()
            ? msg("Your unsaved changes to this agent will be discarded.")
            : msg("Your unsaved changes to this Ditto will be discarded.")
      ),
      confirmLabel: t(msg("Discard changes")),
      cancelLabel: t(msg("Keep editing")),
      variant: "destructive",
    })
      .then((confirmed) => {
        if (disposed) return
        if (confirmed) {
          handleClose()
          afterClose?.()
          return
        }
        if (returnFocusTarget?.isConnected) {
          restoreFocusAfterModalClose(returnFocusTarget, { explicit: true })
        }
      })
      .finally(() => {
        confirmingDiscard = false
      })
  }

  createEffect(
    () => activeKgID(),
    (kg, previous) => {
      if (
        previous === undefined &&
        kg !== undefined &&
        editorKgID() === undefined
      ) {
        const session = editingSession()
        if (session && session.kgID === undefined) {
          setEditorKgID(kg)
        }
        return
      }
      if (previous !== undefined && kg !== previous) {
        setCapabilityDialog(null)
      }
    }
  )

  const handleSave = async () => {
    if (isSaving() || isLoadingItems() || contextError()) return
    // Creating one anyway left a junk "New Thread" agent in the sidebar.
    if (!isEditing() && title().trim() === "") {
      setCreateWithoutName(true)
      document.getElementById("thread-editor-name")?.focus()
      return
    }
    if (nameMissing() || !hasUnsavedEdits()) return
    if (
      !isEditingChat() &&
      toolMode() === "custom" &&
      selectedTools().length === 0
    )
      return
    const editing = isEditing()
    const editingChat = isEditingChat()
    // Text still in the notes field is a note the person wrote, so it saves
    // with everything else. Signal writes land after this tick, so carry the
    // new note alongside the ones already listed.
    const pendingNote = editingChat ? null : addNote()
    const items = pendingNote
      ? [
          ...allItems().filter(
            (item) => item.referenceId !== pendingNote.referenceId
          ),
          pendingNote,
        ]
      : allItems()
    setIsSaving(true)
    try {
      if (
        !editorScope.uid ||
        editorScope.kgID === undefined ||
        editorScope.uid !== user()?.uid ||
        editorScope.kgID !== activeKgID()
      )
        throw new Error("Agent configuration scope changed")
      if (editingChat) {
        await updateThread(editingSession()!.id, {
          title: title().trim() || undefined,
        })
        track("threads", { action: "update", context: "title_only" })
        toast.success(t(msg("Chat updated")))
      } else if (editing) {
        const session = editingSession()!
        const uid = user()?.uid
        const kgID = activeKgID()
        const generation = contextGeneration
        const assertCurrent = () => {
          if (
            !uid ||
            uid !== user()?.uid ||
            kgID !== activeKgID() ||
            generation !== contextGeneration
          )
            throw new Error("Agent configuration scope changed")
        }
        assertCurrent()
        let ttId = thoughtTrainId()
        const trainURL = `${getAPIBaseURL()}/api/v4/users/${uid}/thought-trains`

        // Keep successful steps in local state so a retry does not duplicate
        // the train or items. Never replace unavailable context with an empty
        // train, or report a partial save as success.
        if (!ttId && items.length > 0) {
          const res = await fetchWithDittoHeaders(trainURL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: title().trim() || session.title || t(msg("Ditto")),
            }),
          })
          if (!res.ok) throw new Error("Could not create agent context")
          const train = (await res.json()) as { id: number }
          assertCurrent()
          ttId = train.id
          setThoughtTrainId(ttId)
        }
        if (ttId && !hasSharedContext()) {
          const currentRefs = new Set(items.map((item) => item.referenceId))
          for (const [refId, itemId] of originalItemIds()) {
            if (currentRefs.has(refId)) continue
            assertCurrent()
            const res = await fetchWithDittoHeaders(
              `${trainURL}/${ttId}/items/${itemId}`,
              { method: "DELETE" }
            )
            if (!res.ok) throw new Error("Could not remove agent context")
            assertCurrent()
            setOriginalItemIds((previous) => {
              const next = new Map(previous)
              next.delete(refId)
              return next
            })
          }
          for (const item of items) {
            if (originalItemIds().has(item.referenceId)) continue
            assertCurrent()
            const res = await fetchWithDittoHeaders(
              `${trainURL}/${ttId}/items`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  item_type: item.type,
                  reference_id: item.referenceId,
                  label: item.label,
                  content: item.content || undefined,
                }),
              }
            )
            if (!res.ok) throw new Error("Could not add agent context")
            const saved = (await res.json()) as ThoughtTrainItemFromAPI
            assertCurrent()
            setOriginalItemIds((previous) =>
              new Map(previous).set(item.referenceId, saved.id)
            )
          }
        }
        assertCurrent()
        const detailsChanged =
          details() !== (session.metadata?.description ?? "")
        const contextChanged =
          ttId !== (session.metadata?.thought_train_id ?? null)
        await updateThread(session.id, {
          title: title().trim() || undefined,
          allowedTools: toolMode() === "all" ? [] : selectedTools(),
          ...(detailsChanged || contextChanged
            ? {
                metadata: {
                  ...session.metadata,
                  description: details(),
                  ...(ttId ? { thought_train_id: ttId } : {}),
                },
              }
            : {}),
        })
        let avatarSaveFailed = false
        const targetAgentId = matchedAgentId()
        if (avatarChanged() && targetAgentId) {
          try {
            // Backend PATCH /api/v5/chat-agents/{id} materializes virtual Main
            // (personal and owned Spaces) idempotently, and updateThread above
            // already touched the session row.
            const avatarResult = await updateChatAgent(
              targetAgentId,
              { avatar: { color: avatarColor(), shape: avatarShape() } },
              kgID || undefined
            )
            if (avatarResult.err) {
              avatarSaveFailed = true
            } else if (avatarResult.ok) {
              applyUpdatedChatAgentToCache(queryClient, avatarResult.ok)
              queryClient.invalidateQueries({
                queryKey: [CHAT_AGENTS_QUERY_KEY, kgID || undefined],
              })
              queryClient.invalidateQueries({
                queryKey: ["sessions"],
              })
            }
          } catch {
            avatarSaveFailed = true
          }
        }
        assertCurrent()

        track("threads", {
          action: "update",
          context: items.length > 0 ? "seeded" : "title_only",
        })
        if (avatarSaveFailed) {
          toast.error(
            t(msg("Saved agent details, but couldn’t update the avatar"))
          )
          // Keep the modal open with the user's unsaved avatar pick so they
          // can retry without re-picking.
          return
        }
        toast.success(
          t(isAgentEditor() ? msg("Agent updated") : msg("Ditto updated"))
        )
      } else {
        const uid = editorScope.uid
        const kgID = editorScope.kgID
        const accountVersion = auth.accountScopedStateVersion?.() ?? 0
        const writeScope = captureThreadWriteScope?.()
        const stillInScope = () =>
          writeScope
            ? writeScope.inScope()
            : user()?.uid === uid &&
              activeKgID() === kgID &&
              (auth.accountScopedStateVersion?.() ?? 0) === accountVersion
        const previousActiveThreadId = activeThreadId()
        const agentCopy = isAgentEditor()
        const trimmedTitle = title().trim()
        const trimmedDetails = details()
        const selectedToolList = toolMode() === "all" ? [] : selectedTools()
        const pickedAvatar = avatarCustomized()
          ? { color: avatarColor(), shape: avatarShape() }
          : undefined
        const optimisticMetadata =
          trimmedDetails || pickedAvatar
            ? {
                ...(trimmedDetails ? { description: trimmedDetails } : {}),
                ...(pickedAvatar ? { avatar: pickedAvatar } : {}),
              }
            : undefined
        const createPayload = {
          title: trimmedTitle || undefined,
          thoughtTrainItems: items.length > 0 ? items : undefined,
          allowedTools: selectedToolList,
          ...(optimisticMetadata ? { metadata: optimisticMetadata } : {}),
          welcome: true as const,
        }
        const creationContext = items.length > 0 ? "seeded" : "empty"
        const successMessage = t(
          agentCopy ? msg("Agent created") : msg("Ditto created")
        )
        const errorMessage = t(
          agentCopy
            ? msg("Failed to create agent")
            : msg("Failed to create Ditto")
        )

        const optimisticId = createOptimisticAgentId()
        const optimisticName =
          trimmedTitle || t(agentCopy ? msg("New agent") : msg("New Ditto"))
        const optimisticAgent = buildOptimisticChatAgent({
          optimisticId,
          name: optimisticName,
          kgId: kgID,
          metadata: optimisticMetadata,
        })
        const optimisticSession = buildOptimisticSession(
          optimisticAgent,
          optimisticMetadata
        )

        // Kick off the server request before mutating local caches so the
        // HTTP POST leaves immediately while the optimistic UI paints.
        const creationPromise = createThread(createPayload)
        registerOptimisticAgentCreation(optimisticId, creationPromise)

        // Optimistically insert the new agent into the sidebar/directory cache,
        // open its chat + composer immediately, and close the dialog without
        // blocking on the network round trip.
        insertOptimisticAgentInCache(
          queryClient,
          { kgID, uid },
          optimisticAgent
        )
        registerThreadMetadata?.(optimisticSession, [optimisticAgent])
        setActiveThreadId(optimisticId)
        if (agentCopy) requestMainAgent()

        handleClose()
        setTitle("")
        setSubjects([])
        setMemories([])
        setNotes([])
        setSearchTerm("")
        setToolMode("all")
        setSelectedTools([])
        setIsSaving(false)
        // Schedule composer focus in a microtask so Solid's normal batch
        // commits modal teardown (lifting inert on #root and queuing modal
        // return-focus) before focusMainInput cancels return-focus and focuses
        // the composer, without forcing a second synchronous flush inside the
        // click handler.
        queueMicrotask(() => focusMainInput())

        void creationPromise.then(
          (newSession) => {
            const wasOptimisticActive = activeThreadId() === optimisticId
            const realAgent = chatAgentFromCreatedSession(
              newSession,
              kgID,
              optimisticMetadata
            )
            replaceOptimisticAgentInCache(
              queryClient,
              { kgID, uid },
              optimisticId,
              realAgent
            )
            if (!stillInScope()) {
              unregisterThreadMetadata?.(optimisticId, optimisticId)
              discardOptimisticComposerDraft(
                accountVersion,
                uid,
                kgID,
                optimisticId
              )
              return
            }
            registerThreadMetadata?.(newSession, [realAgent])
            migrateOptimisticComposerDraft(
              accountVersion,
              uid,
              kgID,
              optimisticId,
              newSession.id
            )
            if (wasOptimisticActive) {
              const activeEl =
                typeof document !== "undefined" ? document.activeElement : null
              const activeTextarea =
                activeEl instanceof HTMLTextAreaElement ? activeEl : null
              const selectionStart = activeTextarea?.selectionStart ?? null
              const selectionEnd = activeTextarea?.selectionEnd ?? null
              setActiveThreadId(newSession.id)
              if (activeTextarea) {
                queueMicrotask(() => {
                  if (!activeTextarea.isConnected) return
                  if (document.activeElement !== activeTextarea) {
                    activeTextarea.focus({ preventScroll: true })
                  }
                  if (selectionStart !== null && selectionEnd !== null) {
                    const maxPos = activeTextarea.value.length
                    activeTextarea.setSelectionRange(
                      Math.min(selectionStart, maxPos),
                      Math.min(selectionEnd, maxPos)
                    )
                  }
                })
              }
            }
            unregisterThreadMetadata?.(optimisticId, optimisticId)
            track("threads", {
              action: "create",
              context: creationContext,
            })
            toast.success(successMessage)
          },
          () => {
            const wasOptimisticActive = activeThreadId() === optimisticId
            removeOptimisticAgentFromCache(
              queryClient,
              { kgID, uid },
              optimisticId
            )
            discardOptimisticComposerDraft(
              accountVersion,
              uid,
              kgID,
              optimisticId
            )
            if (stillInScope() && wasOptimisticActive) {
              setActiveThreadId(previousActiveThreadId)
            }
            unregisterThreadMetadata?.(optimisticId, optimisticId)
            toast.error(errorMessage)
          }
        )
        return
      }
      handleClose()
      setTitle("")
      setSubjects([])
      setMemories([])
      setNotes([])
      setSearchTerm("")
      setToolMode("all")
      setSelectedTools([])
      if (!editing) {
        focusMainInput()
      }
    } catch {
      toast.error(
        editingChat
          ? t(msg("Failed to update chat"))
          : editing
            ? t(
                isAgentEditor()
                  ? msg("Failed to update agent")
                  : msg("Failed to update Ditto")
              )
            : t(
                isAgentEditor()
                  ? msg("Failed to create agent")
                  : msg("Failed to create Ditto")
              )
      )
    } finally {
      setIsSaving(false)
    }
  }

  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let contextSectionRef: HTMLElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let contextSearchRef: HTMLInputElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let noteRef: HTMLTextAreaElement | undefined

  // A chip's Remove button leaves with its chip, so hand focus to the matching
  // suggestion, or to the search field when it isn't listed.
  const moveFocusFromRemovedChip = (event: MouseEvent, referenceId: string) => {
    const suggestions = contextSectionRef?.querySelectorAll<HTMLElement>(
      "[data-suggestion-id]"
    )
    moveFocusFromPressed(event, {
      control: Array.from(suggestions ?? []).find(
        (el) => el.dataset.suggestionId === referenceId
      ),
      field: contextSearchRef,
    })
  }

  // Suggestions are toggles: pressing one again takes it back out, and the
  // pressed button stays enabled so it keeps keyboard focus.
  const toggleSubjectFromResult = (s: Subject) => {
    setSubjects((prev) =>
      prev.some((x) => x.referenceId === s.id)
        ? prev.filter((x) => x.referenceId !== s.id)
        : [
            ...prev,
            { type: "subject", referenceId: s.id, label: s.subjectText },
          ]
    )
  }

  const getMemoryLabel = (m: Memory) => {
    const detail = search.pairDetails[m.id]
    if (!detail) return null
    const subjectList = detail.subjects
      ?.map((s) => s.subjectText)
      .slice(0, 4)
      .join(" · ")
    if (subjectList) return subjectList
    if (detail.description && detail.description.trim()) {
      return detail.description.trim().slice(0, 80)
    }
    return detail.timestampFormatted || null
  }

  const toggleMemoryFromResult = (m: Memory) => {
    const label = getMemoryLabel(m) || t(msg("Memory"))
    setMemories((prev) =>
      prev.some((x) => x.referenceId === m.id)
        ? prev.filter((x) => x.referenceId !== m.id)
        : [...prev, { type: "memory", referenceId: m.id, label }]
    )
  }

  const addNote = (): ThoughtTrainSeedItem | null => {
    const text = noteText().trim()
    if (!text) return null
    const note: ThoughtTrainSeedItem = {
      type: "note",
      referenceId: crypto.randomUUID(),
      label: text.slice(0, 50),
      content: text,
    }
    setNotes((prev) => [...prev, note])
    setNoteText("")
    return note
  }

  const showsLook = () =>
    !isEditingChat() && (!isEditing() || !!matchedAgentId())

  // What is set inside "More options", so folding it never hides a choice.
  const moreOptionsSummary = () => {
    const set: string[] = []
    if (notes().length > 0 || noteText().trim() !== "")
      set.push(t(msg("Instructions added")))
    if (hasSelected()) set.push(t(msg("Memory added")))
    if (toolMode() === "custom")
      set.push(
        t(msg("{{count}} selected tools"), { count: selectedTools().length })
      )
    return set.length > 0
      ? set.join(" · ")
      : t(msg("Instructions, memory and tools"))
  }

  const capabilitiesTarget = () => {
    const currentKg = activeKgID()
    const sessionKg = editorKgID()
    if (
      !isEditing() ||
      isEditingChat() ||
      currentKg === undefined ||
      sessionKg === undefined ||
      currentKg !== sessionKg
    ) {
      return null
    }
    const session = editingSession()
    if (!session) return null
    if (session.kgID !== undefined && session.kgID !== currentKg) {
      return null
    }
    const rawAgentId = sessionAgentId(session) || session.id
    if (
      rawAgentId === "other-apps" ||
      rawAgentId.startsWith("external:inference-") ||
      session.type === "external"
    ) {
      return null
    }
    const isMainAlias = rawAgentId === "main" || rawAgentId.startsWith("main:")
    return {
      agentId: isMainAlias ? "main" : rawAgentId,
      agentName:
        title().trim() || (isMainAlias ? t(msg("Ditto")) : t(msg("Agent"))),
      isMain: isMainAlias,
      kgId: currentKg,
    }
  }

  return (
    <Modal
      id={ModalId.newThread}
      title={
        isEditingChat()
          ? t(msg("Edit chat"))
          : isEditing()
            ? t(isAgentEditor() ? msg("Edit agent") : msg("Edit Ditto"))
            : t(isAgentEditor() ? msg("New agent") : msg("New Ditto"))
      }
      initialSize={{ width: 680, height: isEditingChat() ? 260 : 780 }}
      fixedCentered={isWidescreen()}
      class="agent-editor-dialog"
      onRequestClose={handleRequestClose}
    >
      <form
        class="flex h-full min-h-0 min-w-0 flex-col"
        onSubmit={(event) => {
          event.preventDefault()
          void handleSave()
        }}
      >
        <fieldset
          disabled={isSaving()}
          class="agent-editor flex h-full min-h-0 min-w-0 flex-col border-0 p-0 max-sm:[&_button]:min-h-11 max-sm:[&_button]:min-w-11 [@media(pointer:coarse)]:[&_button]:min-h-11 [@media(pointer:coarse)]:[&_button]:min-w-11"
        >
          <div class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-1 pt-1 pb-3">
            <div class="agent-editor__identity">
              <Show when={showsLook()}>
                <div class="agent-editor__pixel" aria-hidden="true">
                  <PixelAvatar
                    id="agent-editor-preview"
                    kind="main"
                    size={104}
                    pixelLook={{ color: avatarColor(), shape: avatarShape() }}
                    hideProp
                  />
                </div>
              </Show>
              <div class="agent-editor__fields">
                {/* Title */}
                <div class="space-y-1.5">
                  <label for="thread-editor-name" class="agent-editor__label">
                    {isEditingChat() ? (
                      <T>Chat name</T>
                    ) : isAgentEditor() ? (
                      <T>Agent name</T>
                    ) : (
                      <T>Ditto name</T>
                    )}
                  </label>
                  <input
                    id="thread-editor-name"
                    type="text"
                    placeholder={
                      isEditingChat()
                        ? t(msg("Chat name"))
                        : t(msg("e.g. Resume Research, Career Chat..."))
                    }
                    value={title()}
                    onInput={(e) => setTitle(e.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (
                        event.key === "Enter" &&
                        !event.isComposing &&
                        !event.shiftKey &&
                        !event.altKey &&
                        !event.ctrlKey &&
                        !event.metaKey
                      ) {
                        event.preventDefault()
                        void handleSave()
                      }
                    }}
                    aria-invalid={nameMissing() ? "true" : undefined}
                    aria-describedby={
                      nameMissing() ? "thread-editor-name-error" : undefined
                    }
                    class={cn(
                      "min-h-12 w-full agent-editor__field px-3.5 py-2.5 text-base",
                      nameMissing() && "is-invalid"
                    )}
                  />
                  <Show when={nameMissing()}>
                    <p
                      id="thread-editor-name-error"
                      role="alert"
                      class="text-sm text-destructive"
                    >
                      {isEditingChat() ? (
                        <T>Give this chat a name.</T>
                      ) : isAgentEditor() ? (
                        <T>Give this agent a name.</T>
                      ) : (
                        <T>Give this Ditto a name.</T>
                      )}
                    </p>
                  </Show>
                </div>

                <Show when={!isEditingChat()}>
                  <div class="space-y-1.5">
                    <label
                      for="thread-editor-details"
                      class="agent-editor__label"
                    >
                      <T>Description</T>
                    </label>
                    <textarea
                      id="thread-editor-details"
                      value={details()}
                      onInput={(event) => setDetails(event.currentTarget.value)}
                      placeholder={t(
                        isAgentEditor()
                          ? msg("What is this agent for?")
                          : msg("What is this Ditto for?")
                      )}
                      rows={2}
                      class="agent-editor__field min-h-20 w-full resize-y px-3.5 py-2.5 text-base leading-6"
                    />
                  </div>
                </Show>
              </div>
            </div>

            <Show when={showsLook()}>
              <PixelAvatarPicker
                showPreview={false}
                color={avatarColor()}
                shape={avatarShape()}
                disabled={isSaving()}
                onColorChange={(nextColor) => {
                  if (nextColor === avatarColor()) return
                  setAvatarColor(nextColor)
                  setAvatarCustomized(true)
                }}
                onShapeChange={(nextShape) => {
                  if (nextShape === avatarShape()) return
                  setAvatarShape(nextShape)
                  setAvatarCustomized(true)
                }}
              />
            </Show>

            {/* The model and space this agent runs in (DITTO-2130). A new
              agent starts on the account's defaults, so this shows once it
              exists, and only once the space is known: an unresolved space
              must not read or write Main's agent. */}
            <Show
              when={
                isEditing() && !isEditingChat() && activeKgID() !== undefined
                  ? editingSession()
                  : undefined
              }
            >
              {(session) => {
                let lastActiveId = untrack(() => activeThreadId())
                let lastActiveAgentId = lastActiveId
                  ? untrack(
                      () =>
                        sessions().find((s) => s.id === lastActiveId)?.agentId
                    )
                  : undefined
                createEffect(
                  () => {
                    const id = activeThreadId()
                    const agentId = id
                      ? sessions().find((s) => s.id === id)?.agentId
                      : undefined
                    return { id, agentId }
                  },
                  ({ id, agentId }) => {
                    if (id !== lastActiveId) {
                      lastActiveId = id
                      lastActiveAgentId = agentId
                    } else if (agentId !== undefined) {
                      lastActiveAgentId = agentId
                    }
                  }
                )
                return (
                  <>
                    <AgentModelField
                      threadId={session().id}
                      kgId={activeKgID() ?? ""}
                      onMoved={() => {
                        const movedAgentId =
                          sessionAgentId(session()) || session().id
                        const currentId = activeThreadId()
                        const currentSession = currentId
                          ? sessions().find((s) => s.id === currentId)
                          : undefined
                        const currentAgentId =
                          currentSession?.agentId ??
                          (currentId === lastActiveId
                            ? lastActiveAgentId
                            : undefined)
                        if (
                          currentId &&
                          (currentId === session().id ||
                            (!!movedAgentId &&
                              (currentId === movedAgentId ||
                                currentAgentId === movedAgentId)))
                        ) {
                          setActiveThreadId(null)
                        }
                        handleClose()
                      }}
                    />
                    {/* Publishing to anyone on Ditto with a fee per message
                      (DITTO-2182). Renders nothing unless the backend says
                      it is available for this account. */}
                    <AgentPublishSection agentId={sessionAgentId(session())} />
                    {/* Dedicated per-agent email address via AWS SES (DITTO-3137).
                      Renders nothing unless the backend says it is available. */}
                    <AgentEmailSection
                      agentId={sessionAgentId(session())}
                      onViewPlans={requestClose}
                    />
                    {/* Individual agent sharing with specific people (collab-shared-agent). */}
                    <AgentSharingSection
                      agentId={sessionAgentId(session())}
                      kgId={activeKgID() ?? ""}
                    />
                  </>
                )
              }}
            </Show>

            <Show when={!isEditingChat()}>
              <details
                class="agent-editor__more group/more"
                open={moreOptionsOpen()}
                onToggle={(event) => {
                  // The Tool permissions disclosure inside toggles on its own.
                  if (event.target !== event.currentTarget) return
                  setMoreOptionsOpen(event.currentTarget.open)
                }}
              >
                <summary
                  class="agent-editor__more-summary"
                  hidden={isEditing()}
                >
                  <span class="min-w-0 flex-1">
                    <span class="block text-sm font-semibold">
                      <T>More options</T>
                    </span>
                    <span class="mt-0.5 block text-sm text-muted-foreground">
                      {moreOptionsSummary()}
                    </span>
                  </span>
                  <BrandIcon
                    name="down"
                    size={18}
                    class="shrink-0 transition-transform group-open/more:rotate-180"
                  />
                </summary>
                <div class="agent-editor__more-body">
                  {/* Notes section */}
                  <Show
                    when={
                      !isEditingChat() &&
                      !isLoadingItems() &&
                      !contextError() &&
                      !hasSharedContext()
                    }
                  >
                    <section
                      class="space-y-3"
                      aria-labelledby="thread-editor-notes-heading"
                    >
                      <h3
                        id="thread-editor-notes-heading"
                        class="text-sm font-semibold"
                      >
                        <T>Instructions &amp; notes</T>
                      </h3>
                      <p class="text-sm leading-6 text-muted-foreground">
                        {t(
                          isAgentEditor()
                            ? msg(
                                "Add free-form context or instructions for this agent."
                              )
                            : msg(
                                "Add free-form context or instructions for this Ditto."
                              )
                        )}
                      </p>
                      <div class="space-y-2">
                        <label for="thread-editor-note" class="sr-only">
                          <T>Add a note or instruction</T>
                        </label>
                        <textarea
                          ref={noteRef}
                          id="thread-editor-note"
                          rows={3}
                          placeholder={t(
                            msg("e.g. Focus on my work experience in SF...")
                          )}
                          value={noteText()}
                          onInput={(e) => setNoteText(e.currentTarget.value)}
                          onKeyDown={(event) => {
                            if (
                              event.key === "Enter" &&
                              (event.ctrlKey || event.metaKey)
                            ) {
                              event.preventDefault()
                              addNote()
                            }
                          }}
                          class="agent-editor__field min-h-20 w-full resize-y px-3.5 py-2.5 text-base leading-6"
                        />
                        <Show when={noteText().trim()}>
                          <div class="flex justify-end">
                            <Button
                              variant="ghost"
                              size="sm"
                              class="min-h-11"
                              onClick={(event) => {
                                // Adding clears the note, which removes this button.
                                moveFocusFromPressed(event, { field: noteRef })
                                addNote()
                              }}
                            >
                              <T>Add another note</T>
                            </Button>
                          </div>
                        </Show>
                      </div>
                      <Show when={notes().length > 0}>
                        <div class="space-y-1.5">
                          <For each={notes()}>
                            {(item, i) => (
                              <div class="flex items-start gap-3 rounded-xl border border-border bg-muted/30 p-3 text-sm leading-6">
                                <FileText class="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
                                <span class="min-w-0 flex-1 whitespace-pre-wrap break-words text-foreground">
                                  {item.content || item.label}
                                </span>
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    moveFocusFromPressed(event, {
                                      field: noteRef,
                                    })
                                    setNotes((prev) =>
                                      prev.filter((_, idx) => idx !== i())
                                    )
                                  }}
                                  class="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-destructive"
                                  aria-label={t(msg("Remove note {{label}}"), {
                                    label: item.label,
                                  })}
                                >
                                  <X class="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </For>
                        </div>
                      </Show>
                    </section>
                  </Show>

                  <Show when={!isEditingChat() && hasSharedContext()}>
                    <p role="status" class="text-sm text-muted-foreground">
                      {t(
                        isAgentEditor()
                          ? msg(
                              "This agent uses context owned by another member. Its subjects, memories, and notes are managed by that member. You can edit its name, description, and tool access here."
                            )
                          : msg(
                              "This Ditto uses context owned by another member. Its subjects, memories, and notes are managed by that member. You can edit its name, description, and tool access here."
                            )
                      )}
                    </p>
                  </Show>

                  <Show when={!isEditingChat() && contextError()}>
                    <div
                      role="alert"
                      class="space-y-2 text-sm text-destructive"
                    >
                      <p>
                        {t(
                          isAgentEditor()
                            ? msg(
                                "Agent context could not be loaded. Retry before saving."
                              )
                            : msg(
                                "Ditto context could not be loaded. Retry before saving."
                              )
                        )}
                      </p>
                      <Button
                        variant="outline"
                        onClick={() => {
                          const id = thoughtTrainId()
                          if (id) void loadThoughtTrainItems(id)
                        }}
                      >
                        <T>Retry loading context</T>
                      </Button>
                    </div>
                  </Show>

                  {/* Loading state for edit mode */}
                  <Show when={!isEditingChat() && isLoadingItems()}>
                    <div class="flex items-center gap-2 text-xs text-muted-foreground py-2 px-1">
                      <div class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                      {t(
                        isAgentEditor()
                          ? msg("Loading agent context...")
                          : msg("Loading Ditto context...")
                      )}
                    </div>
                  </Show>

                  {/* Add Context — always available so users can search to seed even
            when they have no top subjects yet. */}
                  <Show
                    when={
                      !isEditingChat() &&
                      !isLoadingItems() &&
                      !contextError() &&
                      !hasSharedContext()
                    }
                  >
                    <section
                      class="space-y-3"
                      ref={contextSectionRef}
                      aria-labelledby="thread-editor-context-heading"
                    >
                      <h3
                        id="thread-editor-context-heading"
                        class="text-sm font-semibold"
                      >
                        <T>Memory context</T>
                      </h3>
                      <p class="text-sm leading-6 text-muted-foreground">
                        {t(
                          isAgentEditor()
                            ? msg(
                                "Give this agent a head start with relevant subjects and saved memories."
                              )
                            : msg(
                                "Give this Ditto a head start with relevant subjects and saved memories."
                              )
                        )}
                      </p>

                      {/* Selected chips */}
                      <Show when={hasSelected()}>
                        <div class="flex flex-wrap gap-1.5 p-2.5 bg-muted/30 rounded-lg border border-border/50">
                          <For each={subjects()}>
                            {(item, i) => (
                              <span class="flex items-center gap-1 px-2 py-0.5 bg-accent text-accent-foreground border border-border rounded-full text-xs font-medium">
                                <Tag class="h-2.5 w-2.5" />
                                {item.label}
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    moveFocusFromRemovedChip(
                                      event,
                                      item.referenceId
                                    )
                                    setSubjects((prev) =>
                                      prev.filter((_, idx) => idx !== i())
                                    )
                                  }}
                                  class="ml-0.5 hover:text-destructive transition-colors"
                                  aria-label={t(
                                    msg("Remove subject {{label}}"),
                                    {
                                      label: item.label,
                                    }
                                  )}
                                >
                                  <X class="h-3 w-3" />
                                </button>
                              </span>
                            )}
                          </For>
                          <For each={memories()}>
                            {(item, i) => (
                              <span class="flex items-center gap-1 px-2 py-0.5 bg-accent text-accent-foreground border border-border rounded-full text-xs font-medium max-w-[200px]">
                                <Brain class="h-2.5 w-2.5 flex-shrink-0" />
                                <span class="truncate">{item.label}</span>
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    moveFocusFromRemovedChip(
                                      event,
                                      item.referenceId
                                    )
                                    setMemories((prev) =>
                                      prev.filter((_, idx) => idx !== i())
                                    )
                                  }}
                                  class="ml-0.5 hover:text-destructive flex-shrink-0 transition-colors"
                                  aria-label={t(
                                    msg("Remove memory {{label}}"),
                                    {
                                      label: item.label,
                                    }
                                  )}
                                >
                                  <X class="h-3 w-3" />
                                </button>
                              </span>
                            )}
                          </For>
                        </div>
                      </Show>

                      {/* Search input */}
                      <div class="relative">
                        <Search class="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
                        <input
                          ref={contextSearchRef}
                          type="text"
                          placeholder={t(msg("Search subjects or memories..."))}
                          aria-label={t(msg("Search subjects or memories"))}
                          value={searchTerm()}
                          onInput={(e) => setSearchTerm(e.currentTarget.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") event.preventDefault()
                          }}
                          class="min-h-12 w-full agent-editor__field py-2.5 pr-12 pl-11 text-base"
                        />
                        <Show when={searchTerm()}>
                          <button
                            type="button"
                            onClick={() => setSearchTerm("")}
                            class="absolute top-1/2 right-1 flex size-10 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            aria-label={t(msg("Clear search"))}
                          >
                            <X class="h-3.5 w-3.5" />
                          </button>
                        </Show>
                      </div>

                      {/* No search: top subjects, or an empty-state hint when the user
                  has no top subjects yet (the search above still works). */}
                      <Show when={!searchTerm()}>
                        <Show
                          when={
                            topSubjectsResult.isLoading() ||
                            topSubjectsResult.topSubjects().length > 0
                          }
                          fallback={
                            <p class="text-xs text-muted-foreground px-1">
                              <T>
                                Just name it and start chatting — you can add
                                context later.
                              </T>
                            </p>
                          }
                        >
                          <div class="space-y-2">
                            <div class="flex items-center gap-1.5">
                              <Lightbulb class="h-3.5 w-3.5 text-muted-foreground" />
                              <span class="text-xs font-medium text-muted-foreground">
                                <T>Your top subjects</T>
                              </span>
                            </div>
                            <Show
                              when={!topSubjectsResult.isLoading()}
                              fallback={
                                <div class="flex flex-wrap gap-1.5">
                                  <For each={Array(8).fill(null)}>
                                    {() => (
                                      <Skeleton class="h-6 w-16 rounded-full" />
                                    )}
                                  </For>
                                </div>
                              }
                            >
                              <div class="-mx-1 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto p-1">
                                <For each={topSubjectsResult.topSubjects()}>
                                  {(s) => {
                                    const isAdded = () =>
                                      subjects().some(
                                        (x) => x.referenceId === s.id
                                      )
                                    return (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          toggleSubjectFromResult(s)
                                        }
                                        aria-pressed={
                                          isAdded() ? "true" : "false"
                                        }
                                        data-suggestion-id={s.id}
                                        class="px-2.5 py-1 bg-muted/30 text-foreground rounded-full text-sm font-medium hover:bg-accent aria-pressed:border-foreground aria-pressed:bg-accent transition-colors border border-border"
                                      >
                                        {s.subjectText}
                                      </button>
                                    )
                                  }}
                                </For>
                              </div>
                            </Show>
                          </div>
                        </Show>
                      </Show>

                      {/* Search results */}
                      <Show when={searchTerm().length >= 2}>
                        <Show
                          when={!search.isSearching}
                          fallback={
                            <div class="flex items-center gap-2 text-xs text-muted-foreground py-2 px-1">
                              <div class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                              <T>Searching...</T>
                            </div>
                          }
                        >
                          <Switch
                            fallback={
                              <p class="text-xs text-muted-foreground py-2 text-center">
                                <T>
                                  No results for "<Var>{searchTerm()}</Var>"
                                </T>
                              </p>
                            }
                          >
                            <Match
                              when={
                                search.error &&
                                search.subjects.length === 0 &&
                                search.memories.length === 0
                              }
                            >
                              <div class="flex flex-col items-center gap-2 py-2">
                                <p class="text-xs text-destructive text-center">
                                  {search.error}
                                </p>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => search.search(searchTerm())}
                                >
                                  <T>Retry</T>
                                </Button>
                              </div>
                            </Match>
                            <Match
                              when={
                                search.subjects.length > 0 ||
                                search.memories.length > 0
                              }
                            >
                              <div class="rounded-lg border border-border/60 overflow-hidden">
                                {/* Subject results */}
                                <Show when={search.subjects.length > 0}>
                                  <div class="p-3 space-y-2">
                                    <div class="flex items-center gap-1.5">
                                      <Lightbulb class="h-3 w-3 text-muted-foreground" />
                                      <span class="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                                        <T>Subjects</T>
                                      </span>
                                      <span class="text-xs text-muted-foreground/60">
                                        ({search.subjects.length})
                                      </span>
                                    </div>
                                    <div class="flex flex-wrap gap-1.5">
                                      <For each={search.subjects}>
                                        {(s) => {
                                          const isAdded = () =>
                                            subjects().some(
                                              (x) => x.referenceId === s.id
                                            )
                                          return (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                toggleSubjectFromResult(s)
                                              }
                                              aria-pressed={
                                                isAdded() ? "true" : "false"
                                              }
                                              data-suggestion-id={s.id}
                                              class="px-2.5 py-1 bg-muted/30 text-foreground rounded-full text-sm font-medium hover:bg-accent aria-pressed:border-foreground aria-pressed:bg-accent transition-colors border border-border"
                                            >
                                              {s.subjectText}
                                            </button>
                                          )
                                        }}
                                      </For>
                                    </div>
                                  </div>
                                </Show>

                                {/* Divider between sections */}
                                <Show
                                  when={
                                    search.subjects.length > 0 &&
                                    search.memories.length > 0
                                  }
                                >
                                  <div class="h-px bg-border/60" />
                                </Show>

                                {/* Memory results */}
                                <Show when={search.memories.length > 0}>
                                  <div class="p-3 space-y-2">
                                    <div class="flex items-center gap-1.5">
                                      <Brain class="h-3 w-3 text-muted-foreground" />
                                      <span class="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                                        <T>Memories</T>
                                      </span>
                                      <span class="text-xs text-muted-foreground/60">
                                        ({search.memories.length})
                                      </span>
                                    </div>
                                    <div class="-mx-1 max-h-46 space-y-1.5 overflow-y-auto p-1">
                                      <For each={search.memories}>
                                        {(m) => {
                                          const detail = () =>
                                            search.pairDetails[m.id]
                                          const isAdded = () =>
                                            memories().some(
                                              (x) => x.referenceId === m.id
                                            )
                                          const subjectTags = () =>
                                            detail()
                                              ?.subjects?.slice(0, 4)
                                              .map((s) => s.subjectText) ?? []
                                          const description = () => {
                                            const d = detail()
                                            if (!d) return null
                                            return d.description?.trim() || null
                                          }
                                          return (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                toggleMemoryFromResult(m)
                                              }
                                              aria-pressed={
                                                isAdded() ? "true" : "false"
                                              }
                                              data-suggestion-id={m.id}
                                              class="w-full text-left p-2.5 rounded-md border border-border/50 bg-background hover:bg-muted/50 aria-pressed:border-foreground aria-pressed:bg-accent transition-colors group"
                                            >
                                              <Show
                                                when={subjectTags().length > 0}
                                                fallback={
                                                  <span class="text-xs text-muted-foreground italic">
                                                    <T>
                                                      Memory from{" "}
                                                      <Var>
                                                        {detail()
                                                          ?.timestampFormatted ||
                                                          t(
                                                            msg("unknown date")
                                                          )}
                                                      </Var>
                                                    </T>
                                                  </span>
                                                }
                                              >
                                                <div class="flex flex-wrap gap-1 mb-1">
                                                  <For each={subjectTags()}>
                                                    {(tag) => (
                                                      <span class="px-1.5 py-0.5 bg-accent text-accent-foreground rounded text-xs font-medium border border-border">
                                                        {tag}
                                                      </span>
                                                    )}
                                                  </For>
                                                </div>
                                              </Show>
                                              <Show when={description()}>
                                                <p class="text-xs text-muted-foreground line-clamp-1 mt-0.5">
                                                  {description()}
                                                </p>
                                              </Show>
                                              <p class="text-[10px] text-muted-foreground/60 mt-0.5">
                                                {detail()?.timestampFormatted ||
                                                  ""}
                                              </p>
                                            </button>
                                          )
                                        }}
                                      </For>
                                    </div>
                                  </div>
                                </Show>
                              </div>
                            </Match>
                          </Switch>
                        </Show>
                      </Show>
                    </section>
                  </Show>

                  <Show when={capabilitiesTarget()}>
                    {(target) => (
                      <div class="grid gap-2.5 sm:grid-cols-2">
                        <button
                          type="button"
                          data-testid="edit-agent-projects-button"
                          onClick={() => setCapabilityDialog("projects")}
                          class="flex min-h-16 items-center gap-3 rounded-2xl border border-border px-4 py-3 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <BrandIcon name="projects-folder" size={20} />
                          <span class="min-w-0 flex-1">
                            <span class="block text-sm font-semibold">
                              <T>Projects</T>
                            </span>
                            <span class="mt-0.5 block text-xs text-muted-foreground">
                              {target().isMain ? (
                                <T>Repositories &amp; files in context</T>
                              ) : (
                                <T>Attach projects to this agent</T>
                              )}
                            </span>
                          </span>
                          <BrandIcon
                            name="forward"
                            size={16}
                            class="shrink-0 text-muted-foreground"
                          />
                        </button>
                        <button
                          type="button"
                          data-testid="edit-agent-skills-button"
                          onClick={() => setCapabilityDialog("skills")}
                          class="flex min-h-16 items-center gap-3 rounded-2xl border border-border px-4 py-3 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <BrandIcon name="bolt" size={20} />
                          <span class="min-w-0 flex-1">
                            <span class="block text-sm font-semibold">
                              <T>Skills</T>
                            </span>
                            <span class="mt-0.5 block text-xs text-muted-foreground">
                              {target().isMain ? (
                                <T>Reusable instructions for Ditto</T>
                              ) : (
                                <T>Reusable instructions for this agent</T>
                              )}
                            </span>
                          </span>
                          <BrandIcon
                            name="forward"
                            size={16}
                            class="shrink-0 text-muted-foreground"
                          />
                        </button>
                      </div>
                    )}
                  </Show>

                  <Show when={!isEditingChat()}>
                    <details
                      class="agent-editor__tools group"
                      open={toolPermissionsOpen()}
                      onToggle={(event) =>
                        setToolPermissionsOpen(event.currentTarget.open)
                      }
                    >
                      <summary class="flex min-h-16 cursor-pointer list-none items-center gap-3 px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                        <BrandIcon name="connections-settings" size={22} />
                        <span class="min-w-0 flex-1">
                          <span class="block text-sm font-semibold">
                            <T>Tool permissions</T>
                          </span>
                          <span class="mt-1 block text-sm text-muted-foreground">
                            {toolMode() === "all"
                              ? t(msg("All current and future connections"))
                              : t(msg("{{count}} selected tools"), {
                                  count: selectedTools().length,
                                })}
                          </span>
                        </span>
                        <BrandIcon
                          name="down"
                          size={18}
                          class="transition-transform group-open:rotate-180"
                        />
                      </summary>
                      <div class="border-t border-border p-4">
                        <AgentToolPicker
                          showHeading={false}
                          catalog={
                            !agentToolsQuery.isPending &&
                            agentToolsQuery.isSuccess
                              ? agentToolsQuery.data
                              : undefined
                          }
                          // isLoading (isPending && isFetching) — NOT isPending: a disabled
                          // query (graph not ready / read-only) stays "pending" forever, which
                          // would trap the picker in "Loading tools…".
                          loading={agentToolsQuery.isLoading}
                          error={agentToolsQuery.isError}
                          mode={toolMode()}
                          selected={selectedTools()}
                          onModeChange={setToolMode}
                          onSelectedChange={setSelectedTools}
                          requestingConnectionId={requestingConnectionId()}
                          onRequestConnection={requestConnectionAccess}
                        />
                      </div>
                    </details>
                  </Show>
                </div>
              </details>
            </Show>
          </div>

          {/* Footer */}
          <div data-slot="dialog-footer" class="agent-editor__footer">
            <Button
              type="button"
              variant="ghost"
              class="min-h-11 px-4"
              onClick={handleRequestClose}
              disabled={isSaving()}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              class="min-h-11 px-5"
              disabled={
                isSaving() ||
                isLoadingItems() ||
                contextError() ||
                nameMissing() ||
                !hasUnsavedEdits() ||
                (!isEditingChat() &&
                  toolMode() === "custom" &&
                  selectedTools().length === 0)
              }
            >
              {isSaving() ? (
                isEditing() ? (
                  <T>Saving...</T>
                ) : (
                  <T>Creating...</T>
                )
              ) : isEditing() ? (
                <T>Save Changes</T>
              ) : isAgentEditor() ? (
                <T>Create agent</T>
              ) : (
                <T>Create Ditto</T>
              )}
            </Button>
          </div>
        </fieldset>
      </form>
      <Show when={capabilityDialog() === "projects" && capabilitiesTarget()}>
        {(target) => (
          <Errored
            fallback={(_error, reset) => (
              <Dialog
                open
                drawerPriority
                onOpenChange={(open) => !open && setCapabilityDialog(null)}
              >
                <DialogContent class="max-w-sm">
                  <DialogHeader>
                    <DialogTitle>
                      <T>Couldn’t open Projects</T>
                    </DialogTitle>
                    <DialogDescription>
                      <T>
                        Check your connection and try again to manage this
                        agent’s projects.
                      </T>
                    </DialogDescription>
                  </DialogHeader>
                  <DialogFooter class="gap-2">
                    <Button
                      variant="outline"
                      onClick={() => setCapabilityDialog(null)}
                    >
                      <T>Close</T>
                    </Button>
                    <Button onClick={reset}>
                      <T>Try again</T>
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            )}
          >
            <Loading fallback={null}>
              <Show when={`${target().kgId}:${target().agentId}`} keyed>
                {(_scopeKey) => (
                  <LazyAgentProjectsDialog
                    drawerPriority
                    agentId={target().agentId}
                    agentName={target().agentName}
                    onClose={() => setCapabilityDialog(null)}
                  />
                )}
              </Show>
            </Loading>
          </Errored>
        )}
      </Show>
      <Show when={capabilityDialog() === "skills" && capabilitiesTarget()}>
        {(target) => (
          <Errored
            fallback={(_error, reset) => (
              <Dialog
                open
                drawerPriority
                onOpenChange={(open) => !open && setCapabilityDialog(null)}
              >
                <DialogContent class="max-w-sm">
                  <DialogHeader>
                    <DialogTitle>
                      <T>Couldn’t open Skills</T>
                    </DialogTitle>
                    <DialogDescription>
                      <T>
                        Check your connection and try again to manage this
                        agent’s skills.
                      </T>
                    </DialogDescription>
                  </DialogHeader>
                  <DialogFooter class="gap-2">
                    <Button
                      variant="outline"
                      onClick={() => setCapabilityDialog(null)}
                    >
                      <T>Close</T>
                    </Button>
                    <Button onClick={reset}>
                      <T>Try again</T>
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            )}
          >
            <Loading fallback={null}>
              <Show when={`${target().kgId}:${target().agentId}`} keyed>
                {(_scopeKey) => (
                  <LazyAgentSkillsDialog
                    drawerPriority
                    agentId={target().agentId}
                    agentName={target().agentName}
                    onClose={() => setCapabilityDialog(null)}
                  />
                )}
              </Show>
            </Loading>
          </Errored>
        )}
      </Show>
    </Modal>
  )
}
