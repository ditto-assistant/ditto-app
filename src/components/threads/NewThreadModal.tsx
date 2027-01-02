import { removesListItem } from "@/lib/doubleClick"
import {
  Brain,
  FileText,
  Lightbulb,
  Pencil,
  Search,
  Tag,
  X,
} from "@/components/shell/AppIcons"
import {
  createEffect,
  createMemo,
  createSignal,
  Errored,
  flush,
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
import { isConnectionError, toUserFacingError } from "@/lib/errors"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { msg, T, useT, Var } from "@/i18n"
import { ThoughtTrainSeedItem, UpdateSessionParams } from "@/api/sessions"
import { isMainThread, sessionAgentId } from "@/components/threads/agentFolders"
import {
  createNoteEdits,
  createNoteItem,
  ignoreHeldEscape,
  noteItemText,
  onNoteEscape,
} from "@/components/threads/noteEdits"
import { isPlaceholderThreadTitle } from "@/lib/threadTitleDisplay"
import Modal from "@/components/modals/Modal"
import { distinctBotLabel } from "@/components/shell/activeBot"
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
import {
  hasActiveModalRoot,
  restoreFocusAfterModalClose,
} from "@/lib/modal-accessibility"
import { type EditingLoad, useThreads } from "@/hooks/useThreads"
import { requestMainAgent } from "@/hooks/useHomeScreen"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import { useUnifiedMemorySearch } from "@/hooks/useUnifiedMemorySearch"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { getAPIBaseURL } from "@/firebaseConfig"
import { Subject } from "@/types/common"
import {
  ignoreHeldEnter,
  moveFocusFromPressed,
  scheduleRestoreFocusIfDropped,
} from "@/lib/restoreFocusIfDropped"
import { getComprehensivePairDetails } from "@/api/kg"
import {
  attachedMemoryName,
  memoryTitle,
  memoryWhen,
  memoryWords,
  namesLookAlike,
} from "@/components/threads/attachedMemoryName"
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
import { storedPaperLook } from "@/components/shell/storedPaperLook"
import {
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
  keepComposerDraftOfFailedCreation,
  migrateOptimisticComposerDraft,
  registerOptimisticAgentCreation,
  removeOptimisticAgentFromCache,
  replaceOptimisticAgentInCache,
} from "@/lib/optimisticAgentCreation"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  type FailedAgentCreation,
  failedAgentCreationFor,
  forgetFailedAgentCreation,
  keepFailedAgentCreation,
} from "@/lib/failedAgentCreation"
import { createdSessionIdFor, creationRequestId } from "@/lib/optimisticAgentId"
import {
  agentNameInSentence,
  agentNameTooLong,
  MAX_AGENT_NAME_LENGTH,
} from "@/lib/agentNameLimit"
import { isRequestTimeout } from "@/lib/requestDeadline"
import { CreationUnconfirmedError } from "@/lib/settleCreation"
import { ignoreHeldKey } from "@/lib/ignoreHeldKey"
import {
  AGENT_DELETED_UNSAVED,
  CHAT_DELETED_UNSAVED,
  COPY_BEFORE_CLOSING,
  deletedChatFromError,
} from "@/lib/deletedChats"
import { isComposingKey } from "@/lib/isComposingKey"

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

/** Is the person in the middle of writing something? */
const isWriting = () => {
  const field = document.activeElement
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
    return field.value.trim() !== ""
  return (
    field instanceof HTMLElement &&
    field.isContentEditable &&
    !!field.textContent?.trim()
  )
}

/** Room for the focused name's ring above the buttons. */
const NAME_CLEARANCE_PX = 12
const NAME_REVEAL_ENDS = ["pointerdown", "keydown", "wheel"] as const

// Retry, chip removal and dialog dismissal can move focus while Enter is held.
const preventRepeatedToggle = (event: KeyboardEvent) => {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

/** Edit agent before the agent has loaded (DITTO-5379). */
function EditingLoadView(props: { load: EditingLoad }) {
  const t = useT()
  const isWidescreen = useMediaQuery("(min-width: 1280px)")
  let cancelButton: HTMLButtonElement | undefined
  const close = () => props.load.cancel()
  return (
    <Modal
      id={ModalId.newThread}
      title={t(msg("Edit agent"))}
      initialSize={{ width: 680, height: 780 }}
      fixedCentered={untrack(isWidescreen)}
      onRequestClose={close}
    >
      <div class="flex h-full min-h-0 flex-col">
        <div class="min-h-0 flex-1 overflow-hidden p-5 sm:p-6">
          <Show
            when={props.load.failed}
            fallback={
              <div class="space-y-6">
                <p role="status" class="text-sm text-muted-foreground">
                  <T>Loading…</T>
                </p>
                <Skeleton class="h-28 w-full rounded-2xl" />
                <Skeleton class="h-12 w-full rounded-xl" />
                <Skeleton class="h-24 w-full rounded-xl" />
              </div>
            }
          >
            <p role="alert" class="text-sm text-destructive">
              {t(
                msg(
                  "Could not load this agent’s configuration. Please try again."
                )
              )}
            </p>
          </Show>
        </div>
        <div
          data-slot="dialog-footer"
          class="flex shrink-0 gap-3 border-t border-border bg-background px-5 py-4 sm:px-6"
        >
          <Button
            type="button"
            variant="outline"
            class="min-h-12 px-5"
            ref={(button) => {
              cancelButton = button
            }}
            onKeyDown={preventRepeatedToggle}
            onClick={close}
          >
            <T>Cancel</T>
          </Button>
          <Show when={props.load.failed}>
            <Button
              type="button"
              class="min-h-12 px-5"
              onClick={() => {
                // This button goes away while it loads again.
                cancelButton?.focus()
                props.load.retry()
              }}
            >
              <T>Try again</T>
            </Button>
          </Show>
        </div>
      </div>
    </Modal>
  )
}

function RuntimeLoading() {
  return (
    <section class="space-y-3">
      <h3 class="text-base font-semibold">
        <T>Model &amp; space</T>
      </h3>
      <p class="text-sm text-muted-foreground" role="status">
        <T>Loading this agent's model…</T>
      </p>
    </section>
  )
}

export function NewThreadModal() {
  const { editingLoad } = useThreads()
  return (
    <Show when={editingLoad()} fallback={<ThreadEditor />}>
      {(load) => <EditingLoadView load={load()} />}
    </Show>
  )
}

function ThreadEditor() {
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
    readThreadMetadata,
    dropDeletedChat,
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

  // Notifications wait until this window closes, so what fails while it is open
  // is said here, above the buttons (DITTO-5040).
  let disposed = false
  const [failure, setFailure] = createSignal<{
    title: string
    message?: string
  } | null>(null)
  const showFailure = (title: string, message?: string) => {
    if (disposed) toast.error(title, { description: message })
    else setFailure({ title, message })
  }
  const connectionMessage = (error: unknown) =>
    isConnectionError(error) ? toUserFacingError(error, t).message : undefined

  const requestConnectionAccess = async (connectionId: string) => {
    setFailure(null)
    setRequestingConnectionId(connectionId)
    try {
      await requestMCPAccess.mutate(connectionId)
      toast.success(
        t(msg("Access request sent to your company owners and admins"))
      )
    } catch (err) {
      showFailure(t(msg("Request failed")), connectionMessage(err))
    } finally {
      setRequestingConnectionId("")
    }
  }

  const [title, setTitle] = createSignal("")
  const [details, setDetails] = createSignal("")
  const [pickedColor, setAvatarColor] = createSignal<PixelColor>()
  const [pickedShape, setAvatarShape] = createSignal<PixelShape>()
  const [avatarCustomized, setAvatarCustomized] = createSignal(false)
  // Match Customize: a rename can change the automatic look. Only the
  // properties the user explicitly picked override that preview.
  const [avatarSeed, setAvatarSeed] =
    createSignal<Parameters<typeof pixelLookFor>[0]>()
  const loadedAvatar = createMemo(() => {
    const seed = avatarSeed()
    return seed
      ? pixelLookFor({
          ...seed,
          name: title().trim() || seed.name,
          description: details(),
        })
      : pixelLookFor({
          id: "",
          name: title(),
          description: details(),
          draftFallback: { color: "sky", shape: "round" },
        })
  })
  const avatarColor = () => pickedColor() ?? loadedAvatar().color
  const avatarShape = () => pickedShape() ?? loadedAvatar().shape
  const avatarChanged = () =>
    avatarCustomized() &&
    (avatarColor() !== loadedAvatar().color ||
      avatarShape() !== loadedAvatar().shape)
  const [matchedAgentId, setMatchedAgentId] = createSignal<string | null>(null)
  const [subjects, setSubjects] = createSignal<ThoughtTrainSeedItem[]>([])
  const [memories, setMemories] = createSignal<ThoughtTrainSeedItem[]>([])
  const [notes, setNotes] = createSignal<ThoughtTrainSeedItem[]>([])
  const noteEdits = createNoteEdits()
  const [isSaving, setIsSaving] = createSignal(false)
  // Saves the model picked in AgentModelField; null while none waits.
  const [saveModel, setSaveModel] = createSignal<(() => Promise<void>) | null>(
    null
  )
  const [searchTerm, setSearchTerm] = createSignal("")
  const [noteText, updateNoteText] = createSignal("")
  const [noteNeedsAction, setNoteNeedsAction] = createSignal(false)
  const setNoteText = (value: string) => {
    updateNoteText(value)
    if (!value.trim()) setNoteNeedsAction(false)
  }
  const [isLoadingItems, setIsLoadingItems] = createSignal(false)
  const [contextError, setContextError] = createSignal(false)
  let contextGeneration = 0
  let editorScope: { uid?: string; kgID?: string } = {}
  onCleanup(() => contextGeneration++)
  const [toolMode, setToolMode] = createSignal<AgentToolMode>("all")
  // Undefined means this draft has never chosen a limited set. An empty
  // array is a deliberate selection that must stay invalid until edited.
  const [limitedDraft, setSelectedTools] = createSignal<string[] | undefined>(
    undefined
  )
  const selectedTools = () => limitedDraft() ?? []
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
  // What the server holds for each saved note, to send only changed ones.
  const [savedNoteTexts, setSavedNoteTexts] = createSignal<
    ReadonlyMap<string, string>
  >(new Map())
  const noteChanged = (item: ThoughtTrainSeedItem) => {
    const saved = savedNoteTexts().get(item.referenceId)
    return saved !== undefined && saved !== noteItemText(item)
  }

  const isEditing = () => !!editingSession()
  // What the editor opened with, so Save changes is enabled only once the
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
  // A name saved before the limit stays valid until the person changes it.
  const nameTooLong = () =>
    !isEditingChat() &&
    agentNameTooLong(title()) &&
    !(isEditing() && title().trim() === savedFields().title)
  const hasUnsavedEdits = () => !!saveModel() || hasEditsBesidesModel()
  const hasEditsBesidesModel = () => {
    if (!isEditing()) return true
    const saved = savedFields()
    if (title().trim() !== saved.title) return true
    if (isEditingChat()) return false
    if (details() !== saved.details) return true
    if (!sameSet(currentTools(), saved.tools)) return true
    if (avatarChanged()) return true
    const session = editingSession()
    if (thoughtTrainId() !== (session?.metadata?.thought_train_id ?? null))
      return true
    if (hasSharedContext()) return false
    if (
      notes().some(
        (item) =>
          noteEdits.text(item.referenceId)?.trim() === "" ||
          noteChanged(noteEdits.applied(item))
      )
    )
      return true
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
  // What to call each attached memory here, by memory id. The label saved with
  // the agent is only its subjects, which related memories share, and these
  // names stay in the browser.
  const [memoryNames, setMemoryNames] = createSignal<
    Record<string, { name: string; when: string }>
  >({})
  const memoryName = (item: ThoughtTrainSeedItem) =>
    memoryNames()[item.referenceId]?.name || item.label
  const memoryTooltip = (item: ThoughtTrainSeedItem) =>
    [memoryName(item), memoryNames()[item.referenceId]?.when]
      .filter(Boolean)
      .join(" · ")
  // The date, when another attached memory goes by the same name.
  const memoryDate = (item: ThoughtTrainSeedItem) =>
    memories().some(
      (other) =>
        other.referenceId !== item.referenceId &&
        namesLookAlike(memoryName(other), memoryName(item))
    )
      ? memoryNames()[item.referenceId]?.when
      : undefined
  // Attached memories show their saved label until this answers, or if it
  // can't.
  const nameMemories = async (
    items: ThoughtTrainSeedItem[],
    kg: string | undefined
  ) => {
    if (items.length === 0 || kg === undefined) return
    const details = await getComprehensivePairDetails({
      pairIDs: items.map((item) => item.referenceId),
      kg,
    }).catch(() => undefined)
    if (disposed || !details?.ok) return
    const found = Object.entries(details.ok)
    setMemoryNames((prev) => ({
      ...prev,
      ...Object.fromEntries(
        found.map(([id, detail]) => [
          id,
          {
            name: attachedMemoryName(detail) || prev[id]?.name || "",
            when: memoryWhen(detail) || prev[id]?.when || "",
          },
        ])
      ),
    }))
  }
  const allItems = () => [...subjects(), ...memories(), ...notes()]
  const hasSelected = () => subjects().length > 0 || memories().length > 0

  // The failed creation this form was filled in from, if any.
  let restored: FailedAgentCreation | undefined
  const restoreFailedCreation = () => {
    const creation = failedAgentCreationFor({
      uid: user()?.uid,
      kgID: activeKgID(),
      accountVersion: auth.accountScopedStateVersion?.() ?? 0,
    })
    if (!creation) return
    const requestID =
      creation.unconfirmed &&
      creationRequestId(creation.unconfirmed.optimisticId)
    const createdId = requestID && createdSessionIdFor(requestID)
    if (
      createdId &&
      (sessions().some((session) => session.id === createdId) ||
        (sidebarAgents?.() ?? []).some((agent) => agent.id === createdId))
    ) {
      // It was created after all.
      forgetFailedAgentCreation(creation)
      return
    }
    restored = creation
    const { form } = creation
    setTitle(form.title)
    setDetails(form.details)
    setSubjects(form.subjects)
    setMemories(form.memories)
    void nameMemories(form.memories, activeKgID())
    setNotes(form.notes)
    setToolMode(form.toolMode)
    setSelectedTools(form.limitedTools)
    setToolPermissionsOpen(form.toolMode === "custom")
    if (form.avatar) {
      setAvatarColor(form.avatar.color)
      setAvatarShape(form.avatar.shape)
      setAvatarCustomized(true)
    }
    setFailure(creation.failure)
  }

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
      setNoteText("")
      noteEdits.reset()
      setThoughtTrainId(null)
      setOriginalItemIds(new Map())
      setSavedNoteTexts(new Map())
      setIsLoadingItems(false)
      setContextError(false)
      setDetails(
        typeof session?.metadata?.description === "string"
          ? session.metadata.description
          : ""
      )
      // Always reset avatar editor state before any early return so a prior
      // main-agent pick never leaks into a subsequent child-chat rename.
      setAvatarColor(undefined)
      setAvatarShape(undefined)
      setAvatarSeed(undefined)
      setAvatarCustomized(false)
      setMatchedAgentId(null)
      setCapabilityDialog(null)
      if (!session) {
        // Reset for new agent
        setTitle("")
        setSubjects([])
        setMemories([])
        setNotes([])
        setThoughtTrainId(null)
        setOriginalItemIds(new Map())
        setToolMode("all")
        setSelectedTools(undefined)
        setToolPermissionsOpen(false)
        if (!initialEditingSession) restoreFailedCreation()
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
      setAvatarSeed({
        id: editingAgent?.id ?? editingAgentId,
        kind:
          editingAgent?.kind ??
          (editingAgentId === "main" || editingAgentId.startsWith("main:")
            ? "main"
            : "chat"),
        name: editingAgent?.name ?? session.title,
        paperLook: storedPaperLook(existingAvatarMeta),
        pixelLook: storedPixelLook(existingAvatarMeta),
      })
      const allowedTools = session.metadata?.allowed_tools ?? []
      setToolMode(allowedTools.length > 0 ? "custom" : "all")
      setSelectedTools(allowedTools.length ? allowedTools : undefined)
      setToolPermissionsOpen(allowedTools.length > 0)
      const ttId = session.metadata?.thought_train_id
      if (ttId) {
        setThoughtTrainId(ttId)
        if (!hasSharedContext()) void loadThoughtTrainItems(ttId)
      }
    }
  )

  const loadThoughtTrainItems = async (
    trainId: number,
    restoreRetryFocus = false
  ) => {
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
      void nameMemories(newMemories, kgID)
      setNotes(newNotes)
      setOriginalItemIds(idMap)
      setSavedNoteTexts(
        new Map(newNotes.map((item) => [item.referenceId, noteItemText(item)]))
      )
    } catch (e) {
      console.error("Failed to load thought train items:", e)
      if (isCurrent()) setContextError(true)
    } finally {
      if (isCurrent()) {
        setIsLoadingItems(false)
        if (restoreRetryFocus) {
          scheduleRestoreFocusIfDropped(() => {
            if (!isCurrent()) return
            return contextError() ? contextRetryRef : contextSearchRef
          })
        }
      }
    }
  }

  const contextQuery = () => searchTerm().trim()
  const contextReady = () =>
    contextQuery().length >= 2 &&
    search.searchTerm === contextQuery() &&
    !search.isSearching
  const hasResults = () =>
    search.subjects.length > 0 || search.memories.length > 0
  // Matches show as they are found, while the search goes on looking.
  const showsResults = () =>
    contextReady() || (search.searchTerm === contextQuery() && hasResults())
  createEffect(contextQuery, (term) => {
    // Retire the previous request before debouncing its replacement.
    search.clear()
    if (term.length < 2) return
    const id = setTimeout(() => search.search(term), 300)
    return () => clearTimeout(id)
  })

  // The Publish section saves on its own, so its edits are not part of
  // hasUnsavedEdits (which decides what Save changes sends). A private agent
  // has nowhere to keep them: the server stores a public profile only while
  // the agent is published.
  const [publishUnsaved, setPublishUnsaved] = createSignal<
    "private" | "published" | null
  >(null, { ownedWrite: true })
  const hasUnsavedDraft = () => {
    if (isEditing()) {
      return (
        publishUnsaved() !== null ||
        hasUnsavedEdits() ||
        (!isEditingChat() && noteText().trim() !== "")
      )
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

  const publishHint = () => {
    const unsaved = publishUnsaved()
    if (!unsaved || hasUnsavedEdits()) return ""
    return unsaved === "private"
      ? t(
          msg(
            "What you typed under Publish is saved when you publish the agent."
          )
        )
      : t(msg("Changes under Publish are saved with “Save publish settings”."))
  }

  let asking = false
  onCleanup(() => {
    disposed = true
  })

  const handleClose = () => {
    forgetFailedAgentCreation(restored)
    setAvatarCustomized(false)
    setCreateWithoutName(false)
    setFailure(null)
    setSaveModel(null)
    setPublishUnsaved(null)
    setMatchedAgentId(null)
    setCapabilityDialog(null)
    setEditorKgID(undefined)
    modal.createCloseHandler(ModalId.newThread)()
    setEditingSession(null)
  }

  /**
   * Asks before dropping typed text. False keeps the editor open, with focus
   * back on the control in use.
   */
  const confirmLosing = async (question: {
    title: string
    content: string
    confirmLabel: string
  }): Promise<boolean> => {
    const returnFocusTarget =
      typeof document !== "undefined" &&
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    asking = true
    try {
      const confirmed = await requestConfirmation({
        ...question,
        drawerPriority: true,
        cancelLabel: t(msg("Keep editing")),
        variant: "destructive",
      })
      if (disposed) return false
      if (!confirmed && returnFocusTarget?.isConnected)
        restoreFocusAfterModalClose(returnFocusTarget, { explicit: true })
      return confirmed
    } finally {
      asking = false
    }
  }

  const handleRequestClose = () => requestClose()
  /** Closes after any discard confirmation, then runs `afterClose`. */
  const requestClose = async (afterClose?: () => void) => {
    if (isSaving() || asking) return
    if (
      hasUnsavedDraft() &&
      !(await confirmLosing({
        title: t(msg("Discard unsaved changes?")),
        content: t(
          isEditingChat()
            ? msg("Your unsaved changes to this chat will be discarded.")
            : isAgentEditor()
              ? msg("Your unsaved changes to this agent will be discarded.")
              : msg("Your unsaved changes to this Ditto will be discarded.")
        ),
        confirmLabel: t(msg("Discard changes")),
      }))
    )
      return
    handleClose()
    afterClose?.()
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
    if (isSaving() || asking || isLoadingItems() || contextError()) return
    // Creating one anyway left a junk "New Thread" agent in the sidebar.
    if (!isEditing() && title().trim() === "") {
      setCreateWithoutName(true)
      document.getElementById("thread-editor-name")?.focus()
      return
    }
    if (nameMissing() || nameTooLong() || !hasUnsavedEdits()) return
    if (
      !isEditingChat() &&
      toolMode() === "custom" &&
      selectedTools().length === 0
    )
      return
    // Only explicitly added notes are sent. Never silently drop a draft.
    if (!isEditingChat() && !hasSharedContext() && noteText().trim()) {
      setNoteNeedsAction(true)
      returningToNote = true
      noteRef?.focus()
      return
    }
    if (!isEditingChat() && !hasSharedContext()) {
      if (!finishNotes(notes())) return
      flush()
    }
    // Saving closes the editor, and Publish text isn't part of what it saves.
    const unsavedPublish = publishUnsaved()
    if (unsavedPublish) {
      // A held Enter must not go on to answer the question.
      ignoreHeldKey()
      const confirmed = await confirmLosing({
        title: t(msg("Save without your Publish changes?")),
        content: t(
          unsavedPublish === "private"
            ? msg(
                "What you typed under Publish is saved only when you publish the agent. If you save now, it will be discarded."
              )
            : msg(
                "Changes under Publish are saved with “Save publish settings”. If you save now, they will be discarded."
              )
        ),
        confirmLabel: t(msg("Save without them")),
      })
      if (!confirmed) return
    }
    const onlyModelChanged = !hasEditsBesidesModel()
    const editing = isEditing()
    const editingChat = isEditingChat()
    // Saving disables the form, which drops focus from the control in use.
    const controlInUse =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    const showSaveFailure = (title: string, message?: string) => {
      showFailure(title, message)
      if (!disposed) scheduleRestoreFocusIfDropped(() => controlInUse)
    }
    setFailure(null)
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
        const items = allItems()
        let ttId = thoughtTrainId()
        const saved = savedFields()
        const detailsChanged = details() !== saved.details
        const contextChanged = () =>
          ttId !== (session.metadata?.thought_train_id ?? null)
        // Another tab, or the agent itself, may have changed the agent since
        // this editor opened. PATCH replaces the metadata, so build on what is
        // stored now, not on the copy the editor opened with (DITTO-5182).
        // Read before changing notes too: the note list outlives a deleted
        // agent, so those writes would succeed for nobody (DITTO-5443).
        const notesChanged =
          !hasSharedContext() &&
          (items.length !== originalItemIds().size ||
            items.some(
              (item) =>
                !originalItemIds().has(item.referenceId) || noteChanged(item)
            ))
        const stored =
          detailsChanged || contextChanged() || notesChanged
            ? await readThreadMetadata(session.id)
            : undefined
        assertCurrent()
        if (!ttId && typeof stored?.thought_train_id === "number") {
          ttId = stored.thought_train_id
          setThoughtTrainId(ttId)
        }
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
            const savedId = originalItemIds().get(item.referenceId)
            if (savedId !== undefined && !noteChanged(item)) continue
            assertCurrent()
            if (savedId !== undefined) {
              const res = await fetchWithDittoHeaders(
                `${trainURL}/${ttId}/items/${savedId}/content`,
                {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    label: item.label,
                    content: item.content ?? "",
                  }),
                }
              )
              if (!res.ok) throw new Error("Could not update agent context")
              assertCurrent()
              setSavedNoteTexts((previous) =>
                new Map(previous).set(item.referenceId, noteItemText(item))
              )
              continue
            }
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
            if (item.type === "note")
              setSavedNoteTexts((previous) =>
                new Map(previous).set(item.referenceId, noteItemText(item))
              )
          }
        }
        assertCurrent()
        const linkTrain =
          !!ttId && contextChanged() && ttId !== stored?.thought_train_id
        // The server keeps the stored tool list unless `allowedTools` is sent,
        // so an older copy must not travel along in the metadata.
        const { allowed_tools: _allowedTools, ...storedMetadata } = stored ?? {}
        const changes: UpdateSessionParams = {
          ...(title().trim() !== saved.title ? { title: title().trim() } : {}),
          ...(!sameSet(currentTools(), saved.tools)
            ? { allowedTools: currentTools() }
            : {}),
          ...(detailsChanged || linkTrain
            ? {
                metadata: {
                  ...storedMetadata,
                  ...(detailsChanged ? { description: details() } : {}),
                  ...(linkTrain ? { thought_train_id: ttId } : {}),
                },
              }
            : {}),
        }
        if (Object.keys(changes).length > 0)
          await updateThread(session.id, changes)
        // Saved from here on: if the avatar or model fails below, discarding
        // must not claim to undo these.
        setSavedFields({
          title: title().trim(),
          details: details(),
          tools: currentTools(),
        })
        let avatarSaveFailed = false
        let deletedError: unknown
        const targetAgentId = matchedAgentId()
        if (avatarChanged() && targetAgentId) {
          try {
            // Backend PATCH /api/v5/chat-agents/{id} materializes virtual Main
            // (personal and owned Spaces) idempotently.
            const avatarResult = await updateChatAgent(
              targetAgentId,
              { avatar: { color: avatarColor(), shape: avatarShape() } },
              kgID || undefined
            )
            if (avatarResult.err) {
              avatarSaveFailed = true
              deletedError = deletedChatFromError(avatarResult.err)
                ? avatarResult.err
                : undefined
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
        if (deletedError) throw deletedError
        assertCurrent()
        let modelError: unknown
        try {
          await saveModel()?.()
        } catch (error) {
          modelError = error ?? new Error("Could not save agent model")
          console.warn("[agentModel]", error)
        }
        if (deletedChatFromError(modelError)) throw modelError
        assertCurrent()

        track("threads", {
          action: "update",
          context: allItems().length > 0 ? "seeded" : "title_only",
        })
        if (modelError) {
          // The picked model stays, so Save changes tries it again.
          showSaveFailure(
            t(
              avatarSaveFailed
                ? msg(
                    "Saved agent details, but couldn’t update the avatar or model"
                  )
                : onlyModelChanged
                  ? msg("Couldn't change this agent's model")
                  : msg("Saved agent details, but couldn’t change the model")
            ),
            toUserFacingError(modelError, t).message
          )
          return
        }
        if (avatarSaveFailed) {
          showSaveFailure(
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
        const items = allItems()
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
        const form: FailedAgentCreation["form"] = {
          title: title(),
          details: trimmedDetails,
          subjects: subjects(),
          memories: memories(),
          notes: notes(),
          toolMode: toolMode(),
          limitedTools: limitedDraft(),
          avatar: pickedAvatar,
        }
        const request = {
          title: trimmedTitle || undefined,
          thoughtTrainItems: items.length > 0 ? items : undefined,
          allowedTools: selectedToolList,
          ...(optimisticMetadata ? { metadata: optimisticMetadata } : {}),
          welcome: true as const,
        }
        const requestKey = JSON.stringify(request)
        const unconfirmed = restored?.unconfirmed
        const optimisticId =
          unconfirmed?.request === requestKey
            ? unconfirmed.optimisticId
            : createOptimisticAgentId()
        const createPayload = {
          ...request,
          clientRequestID: creationRequestId(optimisticId),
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
        setSelectedTools(undefined)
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
          (error: unknown) => {
            const wasOptimisticActive = activeThreadId() === optimisticId
            removeOptimisticAgentFromCache(
              queryClient,
              { kgID, uid },
              optimisticId
            )
            const typed = keepComposerDraftOfFailedCreation(
              accountVersion,
              uid,
              kgID,
              optimisticId
            )
            if (stillInScope() && wasOptimisticActive) {
              setActiveThreadId(previousActiveThreadId)
            }
            unregisterThreadMetadata?.(optimisticId, optimisticId)
            const unconfirmed =
              isRequestTimeout(error) ||
              error instanceof CreationUnconfirmedError
            const name = agentNameInSentence(optimisticName)
            // Unconfirmed, it may exist already; creating it again with other
            // details could make two.
            const failure = !unconfirmed
              ? {
                  title: errorMessage,
                  message:
                    connectionMessage(error) ??
                    t(msg("Nothing was lost. Try again in a moment.")),
                }
              : error instanceof CreationUnconfirmedError &&
                  isConnectionError(error.cause)
                ? {
                    title: t(
                      msg("Couldn't confirm that {{name}} was created"),
                      {
                        name,
                      }
                    ),
                    message: t(
                      msg(
                        "Check your connection, then look for it in your agents before trying again."
                      )
                    ),
                  }
                : {
                    title: t(
                      msg(
                        "Creating {{name}} is taking too long. It may still appear in your agents, so check there before creating it again."
                      ),
                      { name }
                    ),
                  }
            keepFailedAgentCreation({
              scope: { uid, kgID, accountVersion },
              form,
              failure,
              unconfirmed: unconfirmed
                ? { optimisticId, request: requestKey }
                : undefined,
            })
            const openForm = () => {
              if (modal.getModalState(ModalId.newThread)) return
              setEditingSession(null)
              modal.createOpenHandler(
                ModalId.newThread,
                undefined,
                agentCopy ? "agent" : undefined
              )()
            }
            // Bring the form back, unless the person has moved on to something
            // that a window would interrupt.
            if (
              stillInScope() &&
              wasOptimisticActive &&
              !typed.trim() &&
              !isWriting() &&
              !hasActiveModalRoot()
            ) {
              openForm()
              return
            }
            const reopen = stillInScope()
              ? { label: t(msg("Open form")), onClick: openForm }
              : undefined
            // The message box moved to another chat: offer the text back
            // rather than putting it where it could be sent by mistake.
            const copyTyped =
              stillInScope() && typed.trim()
                ? {
                    label: t(msg("Copy message")),
                    onClick: () => void copyTextToClipboard(typed),
                  }
                : undefined
            toast.error(failure.title, {
              description: failure.message,
              duration: 12_000,
              action: copyTyped ?? reopen,
              cancel: copyTyped && reopen,
            })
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
      setSelectedTools(undefined)
      if (!editing) {
        focusMainInput()
      }
    } catch (error) {
      const deleted = editing ? deletedChatFromError(error) : undefined
      if (deleted) {
        // Trying again can't help: keep the window open to copy from.
        dropDeletedChat(editingSession()!.id, deleted, {
          kgID: editorScope.kgID,
        })
        showSaveFailure(
          t(deleted === "agent" ? AGENT_DELETED_UNSAVED : CHAT_DELETED_UNSAVED),
          t(COPY_BEFORE_CLOSING)
        )
        return
      }
      showSaveFailure(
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
              ),
        connectionMessage(error) ??
          (editing ? t(msg("Your changes aren't saved yet.")) : undefined)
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
  let contextRetryRef: HTMLButtonElement | undefined
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let noteRef: HTMLTextAreaElement | undefined

  // Add, Edit, Remove and save validation can return focus before keyup.
  let returningToNote = false
  const focusAfterNoteAction = (event: MouseEvent) => {
    returningToNote = event.detail === 0
    moveFocusFromPressed(event, { field: noteRef })
  }
  const onNoteKeyDown = (event: KeyboardEvent, finish: () => void) => {
    if (!event.repeat) returningToNote = false
    if (event.key !== "Enter" || isComposingKey(event)) return
    if (returningToNote) {
      event.preventDefault()
      return
    }
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault()
      finish()
    }
  }
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let noteListRef: HTMLDivElement | undefined
  const noteControl = <T extends HTMLElement>(id: string, selector: string) =>
    noteListRef
      ?.querySelector(`[data-note-id="${CSS.escape(id)}"]`)
      ?.querySelector<T>(selector)
  const editNote = (event: MouseEvent, item: ThoughtTrainSeedItem) => {
    noteEdits.start(item)
    flush()
    const field = noteControl<HTMLTextAreaElement>(item.referenceId, "textarea")
    field?.focus()
    field?.setSelectionRange(field.value.length, field.value.length)
    // After focus: leaving another note field clears this.
    returningToNote = event.detail === 0
  }
  // False when one of them has nothing written; its field then has focus.
  const finishNotes = (items: readonly ThoughtTrainSeedItem[]) => {
    const result = noteEdits.finish(items)
    if ("blankId" in result) {
      noteControl(result.blankId, "textarea")?.focus()
      returningToNote = true
      return false
    }
    if (result.notes.size > 0)
      setNotes((previous) =>
        previous.map((item) => result.notes.get(item.referenceId) ?? item)
      )
    return true
  }
  const finishNote = (item: ThoughtTrainSeedItem) => {
    if (!finishNotes([item])) return
    flush()
    noteControl(item.referenceId, "[data-note-edit]")?.focus()
  }
  const cancelNote = (item: ThoughtTrainSeedItem) => {
    noteEdits.cancel(item.referenceId)
    flush()
    noteControl(item.referenceId, "[data-note-edit]")?.focus()
  }

  // The name starts with focus, but the avatar above it can appear or grow
  // afterwards and push it under the buttons. Keep it in view until the person
  // scrolls, types or presses something (DITTO-5041).
  let fieldsRef: HTMLDivElement | undefined
  let nameRef: HTMLInputElement | undefined
  let keepNameInView = true
  const revealName = () => {
    if (
      !keepNameInView ||
      !fieldsRef?.clientHeight ||
      // Touch screens don't focus it, but a form that came back must show it.
      (document.activeElement !== nameRef && !restored)
    )
      return
    const hidden =
      nameRef!.getBoundingClientRect().bottom +
      NAME_CLEARANCE_PX -
      fieldsRef.getBoundingClientRect().bottom
    if (hidden > 0) fieldsRef.scrollTop += hidden
  }
  // An error under the name can open below the buttons, where no one sees why
  // Save changes is off. Bring it into view once it is laid out.
  const revealNameError = (error: HTMLElement) => {
    requestAnimationFrame(() => {
      if (!error.isConnected || !fieldsRef?.clientHeight) return
      const hidden =
        error.getBoundingClientRect().bottom +
        NAME_CLEARANCE_PX -
        fieldsRef.getBoundingClientRect().bottom
      if (hidden > 0) fieldsRef.scrollTop += hidden
    })
  }
  const layoutObserver =
    typeof ResizeObserver === "undefined"
      ? undefined
      : new ResizeObserver(revealName)
  const stopRevealingName = () => {
    keepNameInView = false
    layoutObserver?.disconnect()
    for (const type of NAME_REVEAL_ENDS)
      window.removeEventListener(type, stopRevealingName, true)
  }
  for (const type of NAME_REVEAL_ENDS)
    window.addEventListener(type, stopRevealingName, {
      capture: true,
      passive: true,
    })
  onCleanup(stopRevealingName)

  const [retryingSubjects, setRetryingSubjects] = createSignal(false)
  const retrySubjects = async (event: MouseEvent) => {
    if (retryingSubjects()) return
    const keyboard =
      event.detail === 0 && event.currentTarget === document.activeElement
    setRetryingSubjects(true)
    try {
      await topSubjectsResult.refetch()
    } finally {
      setRetryingSubjects(false)
      if (keyboard && !disposed) {
        scheduleRestoreFocusIfDropped(() =>
          disposed || contextQuery() || topSubjectsResult.error()
            ? undefined
            : contextSearchRef
        )
      }
    }
  }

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

  const memoryExcerpt = (m: Memory) =>
    search.pairDetails[m.id] ? "" : memoryWords(m, contextQuery())
  const toggleMemoryFromResult = (m: Memory) => {
    const item: ThoughtTrainSeedItem = {
      type: "memory",
      referenceId: m.id,
      label: getMemoryLabel(m) || t(msg("Memory")),
    }
    const detail = search.pairDetails[m.id]
    const name = {
      name: attachedMemoryName(detail, m, contextQuery()),
      when: memoryWhen(detail, m),
    }
    setMemoryNames((prev) => ({ ...prev, [m.id]: name }))
    setMemories((prev) =>
      prev.some((x) => x.referenceId === m.id)
        ? prev.filter((x) => x.referenceId !== m.id)
        : [...prev, item]
    )
  }

  const addNote = () => {
    const text = noteText().trim()
    if (!text) return
    setNotes((prev) => [...prev, createNoteItem(text)])
    setNoteText("")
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
    const name =
      title().trim() || (isMainAlias ? t(msg("Ditto")) : t(msg("Agent")))
    const suffix = editAgentSuffix()
    return {
      agentId: isMainAlias ? "main" : rawAgentId,
      agentName: suffix ? agentNameInSentence(name, suffix) : name,
      isMain: isMainAlias,
      kgId: currentKg,
    }
  }

  // The input shows the editable name. Keep just the sidebar suffix in the
  // heading so a long name cannot push the distinguishing part off screen.
  const editAgentSuffix = createMemo(() => {
    const session = editingSession()
    if (!session) return ""
    const agents = sidebarAgents?.() ?? []
    const kg = activeKgID() ?? ""
    const id = sessionAgentId(session) || session.id
    const agent = agents.find(
      (row) => row.id === id && row.kind === "chat" && (row.kgId || "") === kg
    )
    if (!agent) return ""
    const label = distinctBotLabel(agent.id, agents, kg, t(msg("Ditto")))
    return label ? label.slice(agent.name.length) : ""
  })

  return (
    <Modal
      id={ModalId.newThread}
      title={
        isEditingChat()
          ? t(msg("Edit chat"))
          : isEditing()
            ? isAgentEditor()
              ? t(msg("Edit agent")) + editAgentSuffix()
              : t(msg("Edit Ditto"))
            : t(isAgentEditor() ? msg("New agent") : msg("New Ditto"))
      }
      initialSize={{ width: 680, height: isEditingChat() ? 260 : 780 }}
      fixedCentered={isWidescreen()}
      onRequestClose={handleRequestClose}
      // The name is the first field of every form here, and the only required one.
      initialFocus={() => document.getElementById("thread-editor-name")}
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
          <div
            ref={(element) => {
              fieldsRef = element
              layoutObserver?.observe(element)
            }}
            // `relative` keeps visually hidden labels inside this scroller.
            // Without it they stretch the whole window, which then scrolls.
            class="relative flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain p-5 sm:p-6"
          >
            <Show
              when={!isEditingChat() && (!isEditing() || !!matchedAgentId())}
            >
              <div
                ref={(element) => layoutObserver?.observe(element)}
                class="rounded-2xl border border-border/70 bg-muted/20 px-4 py-4"
              >
                <PixelAvatarPicker
                  color={avatarColor()}
                  shape={avatarShape()}
                  previewSize={76}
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
              </div>
            </Show>

            {/* Title. Each label is a block: on an inline label the space below
                it does nothing, and the focus ring touched the words
                (DITTO-5303). */}
            <div class="space-y-2">
              <label for="thread-editor-name" class="block text-sm font-medium">
                {isEditingChat() ? (
                  <T>Chat name</T>
                ) : isAgentEditor() ? (
                  <T>Agent name</T>
                ) : (
                  <T>Ditto name</T>
                )}
              </label>
              <input
                ref={(element) => (nameRef = element)}
                id="thread-editor-name"
                type="text"
                onFocus={revealName}
                placeholder={
                  isEditingChat()
                    ? t(msg("Chat name"))
                    : t(msg("e.g. Resume Research, Career Chat..."))
                }
                value={title()}
                onInput={(e) => setTitle(e.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.isComposing) return
                  // Modified or repeated Enter can still submit the form through the browser.
                  event.preventDefault()
                  if (
                    !isComposingKey(event) &&
                    !event.repeat &&
                    !event.shiftKey &&
                    !event.altKey &&
                    !event.ctrlKey &&
                    !event.metaKey
                  ) {
                    void handleSave()
                  }
                }}
                aria-invalid={
                  nameMissing() || nameTooLong() ? "true" : undefined
                }
                aria-describedby={
                  nameMissing() || nameTooLong()
                    ? "thread-editor-name-error"
                    : undefined
                }
                class={cn(
                  "min-h-12 w-full rounded-xl border border-input bg-background px-4 py-3 text-base focus:outline-none focus:ring-2 focus:ring-ring",
                  (nameMissing() || nameTooLong()) &&
                    "border-destructive focus:ring-destructive"
                )}
              />
              <Show when={nameTooLong()}>
                <p
                  ref={revealNameError}
                  id="thread-editor-name-error"
                  role="alert"
                  class="text-sm text-destructive"
                >
                  {t(msg("Use {{max}} characters or fewer."), {
                    max: MAX_AGENT_NAME_LENGTH,
                  })}
                </p>
              </Show>
              <Show when={nameMissing()}>
                <p
                  ref={revealNameError}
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
              <div class="space-y-2">
                <label
                  for="thread-editor-details"
                  class="block text-sm font-medium"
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
                  rows={3}
                  class="min-h-24 w-full resize-y rounded-xl border border-input bg-background px-4 py-3 text-base leading-6 focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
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
                // These refetch lists the sidebar already reads. Mounted with
                // the form, they would hold it back until those answers land.
                return (
                  <Show when={afterFirstPaint()} fallback={<RuntimeLoading />}>
                    {/* Each part waits for its own answers. Without a boundary
                      here one slow read hides the whole window, which has no
                      loading view above it (DITTO-5379). */}
                    <Loading fallback={<RuntimeLoading />}>
                      <AgentModelField
                        threadId={session().id}
                        kgId={activeKgID() ?? ""}
                        leave={requestClose}
                        onPendingChange={(save) => setSaveModel(() => save)}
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
                    </Loading>
                    {/* Publishing to anyone on Ditto with a fee per message
                      (DITTO-2182). Renders nothing unless the backend says
                      it is available for this account. */}
                    <Loading fallback={null}>
                      <AgentPublishSection
                        agentId={sessionAgentId(session())}
                        leave={requestClose}
                        onUnsavedChange={setPublishUnsaved}
                      />
                    </Loading>
                    {/* Dedicated per-agent email address via AWS SES (DITTO-3137).
                      Renders nothing unless the backend says it is available. */}
                    <Loading fallback={null}>
                      <AgentEmailSection
                        agentId={sessionAgentId(session())}
                        leave={requestClose}
                      />
                    </Loading>
                    {/* Individual agent sharing with specific people (collab-shared-agent). */}
                    <Loading fallback={null}>
                      <AgentSharingSection
                        agentId={sessionAgentId(session())}
                        kgId={activeKgID() ?? ""}
                      />
                    </Loading>
                  </Show>
                )
              }}
            </Show>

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
                  class="text-base font-semibold"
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
                  <Show when={noteNeedsAction()}>
                    <p
                      id="thread-editor-note-error"
                      role="alert"
                      class="text-sm text-destructive"
                    >
                      <T>Add this note or clear it before saving.</T>
                    </p>
                  </Show>
                  <label for="thread-editor-note" class="sr-only">
                    <T>Add a note or instruction</T>
                  </label>
                  <textarea
                    ref={noteRef}
                    id="thread-editor-note"
                    aria-invalid={noteNeedsAction() ? "true" : undefined}
                    aria-describedby={
                      noteNeedsAction() ? "thread-editor-note-error" : undefined
                    }
                    rows={3}
                    placeholder={t(
                      msg("e.g. Focus on my work experience in SF...")
                    )}
                    value={noteText()}
                    onInput={(e) => setNoteText(e.currentTarget.value)}
                    onBlur={() => {
                      returningToNote = false
                    }}
                    onKeyDown={(event) => onNoteKeyDown(event, addNote)}
                    class="min-h-24 w-full resize-y rounded-xl border border-input bg-background px-4 py-3 text-base leading-6 focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                  <div class="flex justify-end">
                    <Button
                      variant="outline"
                      class="min-h-12"
                      onClick={(event) => {
                        // Adding clears the note, which disables this button.
                        focusAfterNoteAction(event)
                        addNote()
                      }}
                      disabled={!noteText().trim()}
                    >
                      <T>Add note</T>
                    </Button>
                  </div>
                </div>
                <Show when={notes().length > 0}>
                  <div
                    ref={noteListRef}
                    class="space-y-1.5"
                    onKeyDown={(event) => {
                      ignoreHeldEnter(event)
                      ignoreHeldEscape(event)
                    }}
                  >
                    <For each={notes()}>
                      {(item, i) => {
                        const id = item.referenceId
                        return (
                          <div
                            data-note-id={id}
                            class="flex items-start gap-3 max-sm:gap-1 rounded-xl border border-border bg-muted/30 p-3 text-sm leading-6"
                          >
                            <FileText class="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
                            <Show
                              when={noteEdits.text(id) !== undefined}
                              fallback={
                                <>
                                  <span class="min-w-0 flex-1 whitespace-pre-wrap break-words text-foreground">
                                    {noteItemText(item)}
                                  </span>
                                  <button
                                    type="button"
                                    data-note-edit
                                    onClick={(event) => editNote(event, item)}
                                    class="-mr-2 flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground max-sm:mr-0"
                                    aria-label={t(msg("Edit note {{label}}"), {
                                      label: noteItemText(item),
                                    })}
                                  >
                                    <Pencil class="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    ref={removesListItem}
                                    type="button"
                                    onClick={(event) => {
                                      focusAfterNoteAction(event)
                                      setNotes((prev) =>
                                        prev.filter((_, idx) => idx !== i())
                                      )
                                    }}
                                    class="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-destructive"
                                    aria-label={t(
                                      msg("Remove note {{label}}"),
                                      {
                                        label: noteItemText(item),
                                      }
                                    )}
                                  >
                                    <X class="h-3.5 w-3.5" />
                                  </button>
                                </>
                              }
                            >
                              <div
                                class="min-w-0 flex-1 space-y-2"
                                onKeyDown={(event) =>
                                  onNoteEscape(event, () => cancelNote(item))
                                }
                              >
                                <Show when={noteEdits.isRefused(id)}>
                                  <p
                                    id={`thread-editor-note-${id}-error`}
                                    role="alert"
                                    class="text-sm text-destructive"
                                  >
                                    <T>
                                      Write something, or cancel to keep the
                                      note as it was.
                                    </T>
                                  </p>
                                </Show>
                                <textarea
                                  aria-label={t(msg("Edit note {{label}}"), {
                                    label: noteItemText(item),
                                  })}
                                  aria-invalid={
                                    noteEdits.isRefused(id) ? "true" : undefined
                                  }
                                  aria-describedby={
                                    noteEdits.isRefused(id)
                                      ? `thread-editor-note-${id}-error`
                                      : undefined
                                  }
                                  value={noteEdits.text(id) ?? ""}
                                  onInput={(event) =>
                                    noteEdits.set(id, event.currentTarget.value)
                                  }
                                  onBlur={() => {
                                    returningToNote = false
                                  }}
                                  onKeyDown={(event) =>
                                    onNoteKeyDown(event, () => finishNote(item))
                                  }
                                  class="field-sizing-content max-h-80 min-h-24 w-full resize-y rounded-xl border border-input bg-background px-4 py-3 text-base leading-6 [overflow-wrap:anywhere] focus:outline-none focus:ring-2 focus:ring-ring"
                                />
                                <div class="flex flex-wrap justify-end gap-2">
                                  <Button
                                    variant="ghost"
                                    class="min-h-12"
                                    aria-label={t(msg("Cancel edit"))}
                                    onClick={() => cancelNote(item)}
                                  >
                                    <T>Cancel</T>
                                  </Button>
                                  <Button
                                    variant="outline"
                                    class="min-h-12"
                                    onClick={() => finishNote(item)}
                                  >
                                    <T>Done</T>
                                  </Button>
                                </div>
                              </div>
                            </Show>
                          </div>
                        )
                      }}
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
              <div role="alert" class="space-y-2 text-sm text-destructive">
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
                  ref={contextRetryRef}
                  onKeyDown={preventRepeatedToggle}
                  onClick={(event) => {
                    const id = thoughtTrainId()
                    if (!id) return
                    const keyboardRetry =
                      event.detail === 0 &&
                      event.currentTarget === document.activeElement
                    void loadThoughtTrainItems(id, keyboardRetry)
                  }}
                >
                  <T>Retry loading context</T>
                </Button>
              </div>
            </Show>

            {/* Loading state for edit mode */}
            <Show when={!isEditingChat() && isLoadingItems()}>
              <div
                role="status"
                class="flex items-center gap-2 text-xs text-muted-foreground py-2 px-1"
              >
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
                  class="text-base font-semibold"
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
                        <span class="flex max-w-full items-center gap-1 px-2 py-0.5 bg-accent text-accent-foreground border border-border rounded-full text-xs font-medium">
                          <Tag class="h-2.5 w-2.5 shrink-0" />
                          <span class="min-w-0 truncate">{item.label}</span>
                          <button
                            ref={removesListItem}
                            type="button"
                            onClick={(event) => {
                              moveFocusFromRemovedChip(event, item.referenceId)
                              setSubjects((prev) =>
                                prev.filter((_, idx) => idx !== i())
                              )
                            }}
                            class="ml-0.5 shrink-0 hover:text-destructive transition-colors"
                            aria-label={t(msg("Remove subject {{label}}"), {
                              label: item.label,
                            })}
                          >
                            <X class="h-3 w-3" />
                          </button>
                        </span>
                      )}
                    </For>
                    <For each={memories()}>
                      {(item, i) => (
                        <span class="flex max-w-full items-center gap-1 px-2 py-0.5 bg-accent text-accent-foreground border border-border rounded-full text-xs font-medium sm:max-w-80">
                          <Brain class="h-2.5 w-2.5 flex-shrink-0" />
                          <span class="min-w-0" title={memoryTooltip(item)}>
                            <span class="block truncate">
                              {memoryName(item)}
                            </span>
                            <Show when={memoryDate(item)}>
                              {(date) => (
                                <span class="block truncate text-[10px] text-muted-foreground">
                                  {date()}
                                </span>
                              )}
                            </Show>
                          </span>
                          <button
                            ref={removesListItem}
                            type="button"
                            onClick={(event) => {
                              moveFocusFromRemovedChip(event, item.referenceId)
                              setMemories((prev) =>
                                prev.filter((_, idx) => idx !== i())
                              )
                            }}
                            class="ml-0.5 hover:text-destructive flex-shrink-0 transition-colors"
                            aria-label={t(msg("Remove memory {{label}}"), {
                              label: memoryDate(item)
                                ? memoryTooltip(item)
                                : memoryName(item),
                            })}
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
                      if (event.key === "Enter" && !event.isComposing)
                        event.preventDefault()
                    }}
                    class="min-h-12 w-full rounded-xl border border-input bg-background py-3 pr-12 pl-11 text-base focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                  <Show when={searchTerm()}>
                    <button
                      type="button"
                      onClick={(event) => {
                        moveFocusFromPressed(event, { field: contextSearchRef })
                        setSearchTerm("")
                      }}
                      class="absolute top-1/2 right-1 flex size-10 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      aria-label={t(msg("Clear search"))}
                    >
                      <X class="h-3.5 w-3.5" />
                    </button>
                  </Show>
                </div>

                {/* No search: top subjects, or an empty-state hint when the user
                  has no top subjects yet (the search above still works). */}
                <Show when={!contextQuery()}>
                  <Show
                    when={
                      (topSubjectsResult.isLoading() && !retryingSubjects()) ||
                      topSubjectsResult.topSubjects().length > 0
                    }
                    fallback={
                      <Show
                        when={
                          retryingSubjects() ||
                          topSubjectsResult.error() !== null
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
                        <div class="flex flex-wrap items-center gap-2 px-1">
                          <p role="alert" class="text-xs text-destructive">
                            {t(msg("Couldn't load subjects"))}
                          </p>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={retryingSubjects()}
                            onKeyDown={preventRepeatedToggle}
                            onClick={retrySubjects}
                          >
                            <T>Try again</T>
                          </Button>
                        </div>
                      </Show>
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
                              {() => <Skeleton class="h-6 w-16 rounded-full" />}
                            </For>
                          </div>
                        }
                      >
                        {/* At most 15, so the window scrolls and none are hidden. */}
                        <div class="flex flex-wrap gap-1.5">
                          <For each={topSubjectsResult.topSubjects()}>
                            {(s) => {
                              const isAdded = () =>
                                subjects().some((x) => x.referenceId === s.id)
                              return (
                                <button
                                  type="button"
                                  onClick={() => toggleSubjectFromResult(s)}
                                  aria-pressed={isAdded() ? "true" : "false"}
                                  onKeyDown={preventRepeatedToggle}
                                  data-suggestion-id={s.id}
                                  class="max-w-full wrap-anywhere px-2.5 py-1 bg-muted/30 text-foreground rounded-full text-sm font-medium hover:bg-accent aria-pressed:border-foreground aria-pressed:bg-accent transition-colors border border-border"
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
                <div role="status">
                  <Show when={contextReady() && !search.error && !hasResults()}>
                    <p class="text-xs text-muted-foreground py-2 text-center wrap-anywhere">
                      <T>
                        No results for "<Var>{contextQuery()}</Var>"
                      </T>
                    </p>
                  </Show>
                </div>
                <Show when={contextQuery().length >= 2}>
                  <Show
                    when={showsResults()}
                    fallback={
                      <div class="flex items-center gap-2 text-xs text-muted-foreground py-2 px-1">
                        <div class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                        <T>Searching...</T>
                      </div>
                    }
                  >
                    <Switch>
                      <Match when={search.error && !hasResults()}>
                        <div class="flex flex-col items-center gap-2 py-2">
                          <p class="text-xs text-destructive text-center">
                            {search.error}
                          </p>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={(event) => {
                              moveFocusFromPressed(event, {
                                field: contextSearchRef,
                              })
                              void search.search(contextQuery())
                            }}
                          >
                            <T>Retry</T>
                          </Button>
                        </div>
                      </Match>
                      <Match when={hasResults()}>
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
                                        onKeyDown={preventRepeatedToggle}
                                        data-suggestion-id={s.id}
                                        class="max-w-full wrap-anywhere px-2.5 py-1 bg-muted/30 text-foreground rounded-full text-sm font-medium hover:bg-accent aria-pressed:border-foreground aria-pressed:bg-accent transition-colors border border-border"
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
                                        onKeyDown={preventRepeatedToggle}
                                        data-suggestion-id={m.id}
                                        class="w-full text-left p-2.5 rounded-md border border-border/50 bg-background hover:bg-muted/50 aria-pressed:border-foreground aria-pressed:bg-accent transition-colors group"
                                      >
                                        {/* The name it gets once attached. */}
                                        <Show when={memoryTitle(detail())}>
                                          {(title) => (
                                            <p class="mb-1 line-clamp-1 wrap-anywhere text-sm font-medium">
                                              {title()}
                                            </p>
                                          )}
                                        </Show>
                                        <Show
                                          when={subjectTags().length > 0}
                                          fallback={
                                            <span class="text-xs text-muted-foreground italic">
                                              <Show
                                                when={memoryExcerpt(m)}
                                                fallback={
                                                  <T>
                                                    Memory from{" "}
                                                    <Var>
                                                      {memoryWhen(
                                                        detail(),
                                                        m
                                                      ) ||
                                                        t(msg("unknown date"))}
                                                    </Var>
                                                  </T>
                                                }
                                              >
                                                {(excerpt) => excerpt()}
                                              </Show>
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
                                          {memoryWhen(detail(), m)}
                                        </p>
                                      </button>
                                    )
                                  }}
                                </For>
                              </div>
                            </div>
                          </Show>
                          {/* More may still be found. */}
                          <Show when={search.isSearching}>
                            <div class="flex items-center gap-2 border-t border-border/60 px-3 py-2 text-xs text-muted-foreground">
                              <div class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                              <T>Searching...</T>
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
                    onKeyDown={preventRepeatedToggle}
                    onClick={() => setCapabilityDialog("projects")}
                    class="flex min-h-16 items-center gap-[min(0.75rem,12px)] rounded-2xl border border-border px-[min(1rem,16px)] py-3 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <BrandIcon name="projects-folder" size={20} />
                    <span class="min-w-0 flex-1 wrap-anywhere">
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
                    onKeyDown={preventRepeatedToggle}
                    onClick={() => setCapabilityDialog("skills")}
                    class="flex min-h-16 items-center gap-[min(0.75rem,12px)] rounded-2xl border border-border px-[min(1rem,16px)] py-3 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <BrandIcon name="bolt" size={20} />
                    <span class="min-w-0 flex-1 wrap-anywhere">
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
                class="group rounded-2xl border border-border"
                open={toolPermissionsOpen()}
                onToggle={(event) =>
                  setToolPermissionsOpen(event.currentTarget.open)
                }
              >
                <summary
                  onKeyDown={preventRepeatedToggle}
                  class="flex min-h-20 cursor-pointer list-none items-center gap-[min(0.75rem,12px)] px-[min(1rem,16px)] py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden"
                >
                  <BrandIcon name="connections-settings" size={22} />
                  <span class="min-w-0 flex-1 wrap-anywhere">
                    <span class="block text-sm font-semibold">
                      <T>Tool permissions</T>
                    </span>
                    <span class="mt-0.5 block text-xs text-muted-foreground">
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
                      !agentToolsQuery.isPending && agentToolsQuery.isSuccess
                        ? agentToolsQuery.data
                        : undefined
                    }
                    // isLoading (isPending && isFetching) — NOT isPending: a disabled
                    // query (graph not ready / read-only) stays "pending" forever, which
                    // would trap the picker in "Loading tools…".
                    loading={agentToolsQuery.isLoading}
                    error={agentToolsQuery.isError}
                    mode={toolMode()}
                    selected={limitedDraft()}
                    onModeChange={setToolMode}
                    onSelectedChange={setSelectedTools}
                    requestingConnectionId={requestingConnectionId()}
                    onRequestConnection={requestConnectionAccess}
                  />
                </div>
              </details>
            </Show>
          </div>

          <Show when={failure()}>
            {(shown) => (
              <div
                role="alert"
                class="shrink-0 border-t border-border bg-background px-5 pt-3 text-sm sm:px-6"
              >
                <p class="font-medium text-destructive">{shown().title}</p>
                <Show when={shown().message}>
                  <p class="text-muted-foreground">{shown().message}</p>
                </Show>
              </div>
            )}
          </Show>

          {/* Why Save changes is off while there is text under Publish. */}
          <Show when={publishHint()}>
            {(hint) => (
              <p
                id="thread-editor-publish-hint"
                role="status"
                class={cn(
                  "shrink-0 bg-background px-5 pt-3 text-sm text-muted-foreground sm:px-6",
                  !failure() && "border-t border-border"
                )}
              >
                {hint()}
              </p>
            )}
          </Show>

          {/* Footer */}
          <div
            data-slot="dialog-footer"
            class={cn(
              "flex shrink-0 gap-3 bg-background px-5 py-4 sm:px-6",
              !failure() && !publishHint() && "border-t border-border"
            )}
          >
            <Button
              type="button"
              variant="outline"
              class="min-h-12 px-5"
              onClick={handleRequestClose}
              disabled={isSaving()}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              class="min-h-12 px-5"
              aria-describedby={
                publishHint() ? "thread-editor-publish-hint" : undefined
              }
              disabled={
                isSaving() ||
                isLoadingItems() ||
                contextError() ||
                nameMissing() ||
                nameTooLong() ||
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
                <T>Save changes</T>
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
