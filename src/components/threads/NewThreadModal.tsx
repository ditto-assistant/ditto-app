import {
  Brain,
  ChevronDown,
  Cpu,
  FileText,
  Lightbulb,
  RotateCcw,
  Search,
  Tag,
  X,
} from "lucide-solid"
import {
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
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { toast } from "sonner-solid"
import { msg, T, useT, Var } from "@/i18n"
import {
  areModelPoliciesEqual,
  MAIN_AGENT_ID,
  type ModelPolicy,
} from "@/api/modelPolicy"
import { ThoughtTrainSeedItem } from "@/api/sessions"
import Modal from "@/components/modals/Modal"
import { ModelPicker } from "@/components/model-picker/ModelPicker"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useComposeContext } from "@/contexts/ComposeContext"
import { ModalId, useModal } from "@/hooks/useModal"
import { useModelPolicy, useSaveAgentModelPolicy } from "@/hooks/useModelPolicy"
import { useThreads } from "@/hooks/useThreads"
import { useTopSubjects } from "@/hooks/useTopSubjects"
import { useUnifiedMemorySearch } from "@/hooks/useUnifiedMemorySearch"
import { useAuth } from "@/hooks/useAuth"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { getAPIBaseURL } from "@/firebaseConfig"
import { Subject } from "@/types/common"
import { Memory } from "@/types/memory"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import {
  type AgentToolMode,
  AgentToolPicker,
} from "@/components/threads/AgentToolPicker"
import {
  useAgentTools,
  useRequestCompanyMCPConnectionAccess,
} from "@/hooks/useAgentTools"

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
  const { focusMainInput } = useComposeContext()
  const {
    createThread,
    updateThread,
    editingSession,
    setEditingSession,
    setActiveThreadId,
  } = useThreads()
  const topSubjectsResult = useTopSubjects()
  const search = useUnifiedMemorySearch()
  const { user } = useAuth()
  const isWidescreen = useMediaQuery("(min-width: 1280px)")
  const agentToolsQuery = useAgentTools()
  const requestMCPAccess = useRequestCompanyMCPConnectionAccess()
  const [requestingConnectionId, setRequestingConnectionId] = createSignal("")

  const requestConnectionAccess = async (connectionId: string) => {
    setRequestingConnectionId(connectionId)
    try {
      await requestMCPAccess.mutateAsync(connectionId)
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
  const [subjects, setSubjects] = createSignal<ThoughtTrainSeedItem[]>([])
  const [memories, setMemories] = createSignal<ThoughtTrainSeedItem[]>([])
  const [notes, setNotes] = createSignal<ThoughtTrainSeedItem[]>([])
  const [isSaving, setIsSaving] = createSignal(false)
  const [searchTerm, setSearchTerm] = createSignal("")
  const [noteText, setNoteText] = createSignal("")
  const [isLoadingItems, setIsLoadingItems] = createSignal(false)
  const [toolMode, setToolMode] = createSignal<AgentToolMode>("all")
  const [selectedTools, setSelectedTools] = createSignal<string[]>([])
  // Track the thought_train_id for editing (to add/remove items via v4 API)
  const [thoughtTrainId, setThoughtTrainId] = createSignal<number | null>(null)
  // Track original item IDs for deletion
  const [originalItemIds, setOriginalItemIds] = createSignal<
    Map<string, number>
  >(new Map())

  const isEditing = () => !!editingSession()
  const allItems = () => [...subjects(), ...memories(), ...notes()]

  // Model policy (CONTRACT §1/§5). An existing agent is addressed by its
  // `agentId` (older sessions without one are their own agent, so fall back to
  // the thread id). A new agent starts from a copy of Main's policy and only
  // gets an override written after creation when the user changed it.
  const editingAgentId = createMemo(() => {
    const session = editingSession()
    if (!session) return ""
    return session.agentId?.trim() || session.id
  })
  const agentPolicy = useModelPolicy(() => editingAgentId() || MAIN_AGENT_ID)
  const saveAgentModelPolicy = useSaveAgentModelPolicy()
  const [draftPolicy, setDraftPolicy] = createSignal<ModelPolicy | null>(null)
  const [modelSectionOpen, setModelSectionOpen] = createSignal(false)
  const effectivePolicy = (): ModelPolicy =>
    draftPolicy() ?? agentPolicy.policy()
  const policyChanged = () => {
    const draft = draftPolicy()
    return !!draft && !areModelPoliciesEqual(draft, agentPolicy.policy())
  }
  const modelSummary = () => {
    const slug = effectivePolicy().model
    const idx = slug.indexOf("/")
    return idx >= 0 ? slug.slice(idx + 1) : slug
  }
  const resetPolicyToMain = () => {
    setDraftPolicy(null)
    agentPolicy.reset()
    track("threads", { action: "model_policy_reset" })
  }
  const hasSelected = () => subjects().length > 0 || memories().length > 0

  // Load existing data when editing. Key the effect on the session *id* (not the
  // object reference) so a background sessions() refetch — which produces a new
  // object with the same id — doesn't re-seed the title and clobber an
  // in-progress rename. We intentionally don't defer: the modal mounts fresh
  // with editingSession already set, so the first run must seed the title.
  createEffect(
    on(
      () => editingSession()?.id ?? null,
      () => {
        const session = editingSession()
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
          setDraftPolicy(null)
          setModelSectionOpen(false)
          return
        }

        setDraftPolicy(null)
        setModelSectionOpen(false)
        setTitle(session.title || "")
        const allowedTools = session.metadata?.allowed_tools ?? []
        setToolMode(allowedTools.length > 0 ? "custom" : "all")
        setSelectedTools(allowedTools)
        const ttId = session.metadata?.thought_train_id
        if (ttId) {
          setThoughtTrainId(ttId)
          loadThoughtTrainItems(ttId)
        }
      }
    )
  )

  const loadThoughtTrainItems = async (trainId: number) => {
    const uid = user()?.uid
    if (!uid) return
    setIsLoadingItems(true)
    try {
      const res = await fetchWithDittoHeaders(
        `${getAPIBaseURL()}/api/v4/users/${uid}/thought-trains`
      )
      if (!res.ok) return
      const data = (await res.json()) as {
        thought_trains: ThoughtTrainFromAPI[]
      }
      const train = data.thought_trains?.find(
        (t: ThoughtTrainFromAPI) => t.id === trainId
      )
      if (!train?.items) return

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
    } finally {
      setIsLoadingItems(false)
    }
  }

  // Debounce search
  createEffect(() => {
    const term = searchTerm()
    if (term.length < 2) {
      search.clear()
      return
    }
    const id = setTimeout(() => search.search(term), 300)
    onCleanup(() => clearTimeout(id))
  })

  const handleClose = () => {
    modal.createCloseHandler(ModalId.newThread)()
    setEditingSession(null)
  }

  const handleSave = async () => {
    if (toolMode() === "custom" && selectedTools().length === 0) return
    const editing = isEditing()
    setIsSaving(true)
    try {
      if (editing) {
        const session = editingSession()!
        const uid = user()?.uid

        // The thought-train sync below is best-effort: if any of these
        // intermediate writes fail, we still want the final updateThread —
        // which carries the title and the tool allowlist — to run.
        try {
          let ttId = thoughtTrainId()

          // If no thought train exists yet but user added items, create one
          if (uid && !ttId && allItems().length > 0) {
            const createRes = await fetchWithDittoHeaders(
              `${getAPIBaseURL()}/api/v4/users/${uid}/thought-trains`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  name: title() || session.title || "Agent",
                }),
              }
            )
            if (createRes.ok) {
              const trainData = (await createRes.json()) as { id: number }
              ttId = trainData.id
              // Update session metadata with the new thought_train_id
              await updateThread(session.id, {
                metadata: { thought_train_id: ttId },
              })
            }
          }

          if (uid && ttId) {
            // Verify the thought train exists in this environment's DB.
            // Session metadata may reference a thought train from a different
            // environment (staging vs prod share the same S3 bucket).
            const verifyRes = await fetchWithDittoHeaders(
              `${getAPIBaseURL()}/api/v4/users/${uid}/thought-trains`
            )
            let trainExists = false
            if (verifyRes.ok) {
              const data = (await verifyRes.json()) as {
                thought_trains: { id: number }[]
              }
              trainExists = data.thought_trains?.some(
                (t: { id: number }) => t.id === ttId
              )
            }

            // Recreate thought train if it doesn't exist in this environment
            if (!trainExists) {
              const createRes = await fetchWithDittoHeaders(
                `${getAPIBaseURL()}/api/v4/users/${uid}/thought-trains`,
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    name: title() || session.title || "Agent",
                  }),
                }
              )
              if (createRes.ok) {
                const trainData = (await createRes.json()) as { id: number }
                ttId = trainData.id
                await updateThread(session.id, {
                  metadata: { thought_train_id: ttId },
                })
                // All items are new since we recreated the train
                setOriginalItemIds(new Map())
              }
            }

            // Remove items that were in original but not in current
            const currentRefIds = new Set(allItems().map((i) => i.referenceId))
            for (const [refId, itemId] of originalItemIds()) {
              if (!currentRefIds.has(refId)) {
                await fetchWithDittoHeaders(
                  `${getAPIBaseURL()}/api/v4/users/${uid}/thought-trains/${ttId}/items/${itemId}`,
                  { method: "DELETE" }
                )
              }
            }
            // Add items that are new (not in original)
            for (const item of allItems()) {
              if (!originalItemIds().has(item.referenceId)) {
                await fetchWithDittoHeaders(
                  `${getAPIBaseURL()}/api/v4/users/${uid}/thought-trains/${ttId}/items`,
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
              }
            }
          }
        } catch (e) {
          console.error("Failed to sync agent context:", e)
          toast.error(t(msg("Some agent context could not be saved")))
        }

        // The model policy lives on the agent (not in session metadata), so
        // it is written before the final session update and can't clobber
        // allowedTools. Left untouched when the user did not change it.
        if (policyChanged()) {
          agentPolicy.update(draftPolicy()!)
          track("threads", { action: "model_policy_update" })
        }

        // Deliberately last: this write carries allowedTools (and the title),
        // so the intermediate metadata updates above can't clobber it.
        await updateThread(session.id, {
          title: title() || undefined,
          allowedTools: toolMode() === "all" ? [] : selectedTools(),
        })

        track("threads", {
          action: "update",
          context: allItems().length > 0 ? "seeded" : "title_only",
        })
        toast.success(t(msg("Agent updated")))
      } else {
        const newSession = await createThread({
          title: title() || undefined,
          thoughtTrainItems: allItems().length > 0 ? allItems() : undefined,
          allowedTools: toolMode() === "all" ? [] : selectedTools(),
        })
        setActiveThreadId(newSession.id)
        track("threads", {
          action: "create",
          context: allItems().length > 0 ? "seeded" : "empty",
        })
        // Only agents whose model setup diverges from Main get an override;
        // otherwise the new agent keeps inheriting Main at turn time.
        const draft = draftPolicy()
        if (draft && policyChanged()) {
          const newAgentId = newSession.agentId?.trim() || newSession.id
          try {
            await saveAgentModelPolicy(newAgentId, draft)
            track("threads", { action: "model_policy_create" })
          } catch (e) {
            console.error("Failed to save the new agent's model policy:", e)
            toast.error(
              t(msg("Agent created, but its model setup could not be saved"))
            )
          }
        }
        toast.success(t(msg("Agent created")))
      }
      handleClose()
      setDraftPolicy(null)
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
        editing
          ? t(msg("Failed to update agent"))
          : t(msg("Failed to create agent"))
      )
    } finally {
      setIsSaving(false)
    }
  }

  const addSubjectFromResult = (s: Subject) => {
    if (subjects().some((x) => x.referenceId === s.id)) return
    setSubjects((prev) => [
      ...prev,
      { type: "subject", referenceId: s.id, label: s.subjectText },
    ])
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

  const addMemoryFromResult = (m: Memory) => {
    if (memories().some((x) => x.referenceId === m.id)) return
    const label = getMemoryLabel(m) || t(msg("Memory"))
    setMemories((prev) => [
      ...prev,
      { type: "memory", referenceId: m.id, label },
    ])
  }

  const addNote = () => {
    const text = noteText().trim()
    if (!text) return
    setNotes((prev) => [
      ...prev,
      {
        type: "note",
        referenceId: crypto.randomUUID(),
        label: text.slice(0, 50),
        content: text,
      },
    ])
    setNoteText("")
  }

  return (
    <Modal
      id={ModalId.newThread}
      title={isEditing() ? t(msg("Edit Agent")) : t(msg("New Agent"))}
      initialSize={{ width: 620, height: 740 }}
      fixedCentered={isWidescreen()}
    >
      <div class="flex flex-col gap-5 p-4 h-full overflow-y-auto">
        {/* Title */}
        <div class="space-y-1.5">
          <label class="text-sm font-medium">
            <T>Agent name</T>
          </label>
          <input
            type="text"
            placeholder={t(msg("e.g. Resume Research, Career Chat..."))}
            value={title()}
            onInput={(e) => setTitle(e.currentTarget.value)}
            class="w-full px-3 py-2 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
          />
        </div>

        <AgentToolPicker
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
          selected={selectedTools()}
          onModeChange={setToolMode}
          onSelectedChange={setSelectedTools}
          requestingConnectionId={requestingConnectionId()}
          onRequestConnection={requestConnectionAccess}
        />

        {/* Model — collapsed by default; the agent's policy (or a copy of
            Main's for a new agent) is edited in place and written on save. */}
        <div
          class="rounded-md border border-border"
          data-testid="agent-model-section"
        >
          <button
            type="button"
            aria-expanded={modelSectionOpen()}
            aria-controls="agent-model-section-body"
            onClick={() => setModelSectionOpen((open) => !open)}
            class="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted/50 rounded-md focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <Cpu class="h-4 w-4 shrink-0 text-muted-foreground" />
            <span class="text-sm font-medium">
              <T>Model</T>
            </span>
            <span
              class="ml-auto min-w-0 truncate text-xs text-muted-foreground"
              data-testid="agent-model-summary"
            >
              {modelSummary()}
            </span>
            <Show when={effectivePolicy().mode === "fusion"}>
              <span class="shrink-0 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">
                <T>Fusion</T>
              </span>
            </Show>
            <Show when={policyChanged()}>
              <span
                class="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
                aria-label={t(msg("Unsaved model changes"))}
              />
            </Show>
            <ChevronDown
              class={cn(
                "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
                modelSectionOpen() && "rotate-180"
              )}
            />
          </button>
          <Show when={modelSectionOpen()}>
            <div
              id="agent-model-section-body"
              class="space-y-2 border-t border-border px-3 py-2"
            >
              <div class="flex min-h-7 items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span>
                  <Switch>
                    <Match when={!isEditing()}>
                      <T>Starts from your main setup</T>
                    </Match>
                    <Match when={draftPolicy() || !agentPolicy.inherited()}>
                      <T>Custom setup for this agent</T>
                    </Match>
                    <Match when={agentPolicy.inherited()}>
                      <T>Inherits main setup</T>
                    </Match>
                  </Switch>
                </span>
                <Show when={isEditing() && !agentPolicy.inherited()}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    class="h-7 px-2 text-xs"
                    disabled={agentPolicy.isResetting() || isSaving()}
                    onClick={resetPolicyToMain}
                  >
                    <RotateCcw class="mr-1 h-3 w-3" />
                    <T>Reset to main</T>
                  </Button>
                </Show>
              </div>
              <div class="h-[22rem] max-h-[55vh] overflow-hidden rounded-md border border-border">
                <ModelPicker
                  variant="compact"
                  value={effectivePolicy()}
                  onChange={setDraftPolicy}
                  isSaving={isSaving()}
                  idPrefix="agent-model"
                  scrollGuard
                />
              </div>
            </div>
          </Show>
        </div>

        {/* Loading state for edit mode */}
        <Show when={isLoadingItems()}>
          <div class="flex items-center gap-2 text-xs text-muted-foreground py-2 px-1">
            <div class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
            <T>Loading agent context...</T>
          </div>
        </Show>

        {/* Add Context — always available so users can search to seed even
            when they have no top subjects yet. */}
        <Show when={!isLoadingItems()}>
          <div class="space-y-3">
            {/* Section header */}
            <div class="flex items-center gap-2">
              <div class="h-px flex-1 bg-border" />
              <span class="text-xs font-medium text-muted-foreground uppercase tracking-wider px-1">
                <T>Add Context</T>
              </span>
              <div class="h-px flex-1 bg-border" />
            </div>
            <p class="text-xs text-muted-foreground -mt-1">
              <T>
                Give this agent a head start with relevant subjects, memories,
                or notes.
              </T>
            </p>

            {/* Selected chips */}
            <Show when={hasSelected()}>
              <div class="flex flex-wrap gap-1.5 p-2.5 bg-muted/30 rounded-lg border border-border/50">
                <For each={subjects()}>
                  {(item, i) => (
                    <span class="flex items-center gap-1 px-2 py-0.5 bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/20 rounded-full text-xs font-medium">
                      <Tag class="h-2.5 w-2.5" />
                      {item.label}
                      <button
                        onClick={() =>
                          setSubjects((prev) =>
                            prev.filter((_, idx) => idx !== i())
                          )
                        }
                        class="ml-0.5 hover:text-destructive transition-colors"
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
                    <span class="flex items-center gap-1 px-2 py-0.5 bg-purple-500/15 text-purple-700 dark:text-purple-400 border border-purple-500/20 rounded-full text-xs font-medium max-w-[200px]">
                      <Brain class="h-2.5 w-2.5 flex-shrink-0" />
                      <span class="truncate">{item.label}</span>
                      <button
                        onClick={() =>
                          setMemories((prev) =>
                            prev.filter((_, idx) => idx !== i())
                          )
                        }
                        class="ml-0.5 hover:text-destructive flex-shrink-0 transition-colors"
                        aria-label={t(msg("Remove memory {{label}}"), {
                          label: item.label,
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
              <Search class="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
              <input
                type="text"
                placeholder={t(msg("Search subjects or memories..."))}
                value={searchTerm()}
                onInput={(e) => setSearchTerm(e.currentTarget.value)}
                class="w-full pl-8 pr-3 py-2 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
              />
              <Show when={searchTerm()}>
                <button
                  onClick={() => setSearchTerm("")}
                  class="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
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
                      Just name it and start chatting — you can add context
                      later.
                    </T>
                  </p>
                }
              >
                <div class="space-y-2">
                  <div class="flex items-center gap-1.5">
                    <Lightbulb class="h-3.5 w-3.5 text-amber-500" />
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
                    <div class="flex flex-wrap gap-1.5 max-h-[88px] overflow-y-auto">
                      <For each={topSubjectsResult.topSubjects()}>
                        {(s) => {
                          const isAdded = () =>
                            subjects().some((x) => x.referenceId === s.id)
                          return (
                            <button
                              onClick={() => addSubjectFromResult(s)}
                              disabled={isAdded()}
                              class="px-2.5 py-1 bg-amber-500/10 text-amber-700 dark:text-amber-400 rounded-full text-xs font-medium hover:bg-amber-500/20 disabled:opacity-40 disabled:cursor-default transition-colors border border-amber-500/15"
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
                      search.subjects.length > 0 || search.memories.length > 0
                    }
                  >
                    <div class="rounded-lg border border-border/60 overflow-hidden">
                      {/* Subject results */}
                      <Show when={search.subjects.length > 0}>
                        <div class="p-3 space-y-2">
                          <div class="flex items-center gap-1.5">
                            <Lightbulb class="h-3 w-3 text-amber-500" />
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
                                  subjects().some((x) => x.referenceId === s.id)
                                return (
                                  <button
                                    onClick={() => addSubjectFromResult(s)}
                                    disabled={isAdded()}
                                    class="px-2.5 py-1 bg-amber-500/10 text-amber-700 dark:text-amber-400 rounded-full text-xs font-medium hover:bg-amber-500/20 disabled:opacity-40 disabled:cursor-default transition-colors border border-amber-500/15"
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
                            <Brain class="h-3 w-3 text-purple-500" />
                            <span class="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                              <T>Memories</T>
                            </span>
                            <span class="text-xs text-muted-foreground/60">
                              ({search.memories.length})
                            </span>
                          </div>
                          <div class="space-y-1.5 max-h-44 overflow-y-auto">
                            <For each={search.memories}>
                              {(m) => {
                                const detail = () => search.pairDetails[m.id]
                                const isAdded = () =>
                                  memories().some((x) => x.referenceId === m.id)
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
                                    onClick={() => addMemoryFromResult(m)}
                                    disabled={isAdded()}
                                    class="w-full text-left p-2.5 rounded-md border border-border/50 bg-background hover:bg-muted/50 disabled:opacity-40 disabled:cursor-default transition-colors group"
                                  >
                                    <Show
                                      when={subjectTags().length > 0}
                                      fallback={
                                        <span class="text-xs text-muted-foreground italic">
                                          <T>
                                            Memory from{" "}
                                            <Var>
                                              {detail()?.timestampFormatted ||
                                                t(msg("unknown date"))}
                                            </Var>
                                          </T>
                                        </span>
                                      }
                                    >
                                      <div class="flex flex-wrap gap-1 mb-1">
                                        <For each={subjectTags()}>
                                          {(tag) => (
                                            <span class="px-1.5 py-0.5 bg-purple-500/10 text-purple-700 dark:text-purple-400 rounded text-[10px] font-medium border border-purple-500/15">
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
                                      {detail()?.timestampFormatted || ""}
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
          </div>
        </Show>

        {/* Notes section */}
        <Show when={!isLoadingItems()}>
          <div class="space-y-2.5">
            <div class="flex items-center gap-2">
              <div class="h-px flex-1 bg-border" />
              <div class="flex items-center gap-1.5">
                <FileText class="h-3.5 w-3.5 text-blue-500" />
                <span class="text-xs font-medium text-muted-foreground uppercase tracking-wider px-0.5">
                  <T>Notes</T>
                </span>
              </div>
              <div class="h-px flex-1 bg-border" />
            </div>
            <p class="text-xs text-muted-foreground">
              <T>Add free-form context or instructions for this agent.</T>
            </p>
            <div class="flex gap-2">
              <input
                type="text"
                placeholder={t(
                  msg("e.g. Focus on my work experience in SF...")
                )}
                value={noteText()}
                onInput={(e) => setNoteText(e.currentTarget.value)}
                onKeyDown={(e) => e.key === "Enter" && addNote()}
                class="flex-1 px-3 py-2 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
              />
              <Button variant="outline" size="sm" onClick={addNote}>
                <T>Add</T>
              </Button>
            </div>
            <Show when={notes().length > 0}>
              <div class="space-y-1.5">
                <For each={notes()}>
                  {(item, i) => (
                    <div class="flex items-start gap-2 p-2.5 bg-blue-500/5 border border-blue-500/15 rounded-md text-xs">
                      <FileText class="h-3.5 w-3.5 mt-0.5 flex-shrink-0 text-blue-500" />
                      <span class="flex-1 text-foreground/80">
                        {item.content || item.label}
                      </span>
                      <button
                        onClick={() =>
                          setNotes((prev) =>
                            prev.filter((_, idx) => idx !== i())
                          )
                        }
                        class="hover:text-destructive flex-shrink-0 text-muted-foreground transition-colors"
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
          </div>
        </Show>

        {/* Footer */}
        <div class="flex justify-end gap-2 pt-1 mt-auto">
          <Button variant="outline" onClick={handleClose} disabled={isSaving()}>
            <T>Cancel</T>
          </Button>
          <Button
            onClick={handleSave}
            disabled={
              isSaving() ||
              (toolMode() === "custom" && selectedTools().length === 0)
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
            ) : (
              <T>Create Agent</T>
            )}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
