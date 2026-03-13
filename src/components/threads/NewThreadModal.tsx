import { Brain, FileText, Lightbulb, Search, Tag, Users, X } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
} from "solid-js"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { toast } from "sonner-solid"
import { ThoughtTrainSeedItem } from "@/api/sessions"
import { FriendshipResponse } from "@/api/friends"
import Modal from "@/components/modals/Modal"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useComposeContext } from "@/contexts/ComposeContext"
import { useFriendsList } from "@/hooks/useFriends"
import { useMemorySharingList } from "@/hooks/useMemorySharing"
import { ModalId, useModal } from "@/hooks/useModal"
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
  const modal = useModal()
  const { focusMainInput } = useComposeContext()
  const {
    createThread,
    createFriendThread,
    updateThread,
    editingSession,
    setEditingSession,
    setActiveThreadId,
  } = useThreads()
  const friendsQuery = useFriendsList()
  const memorySharingQuery = useMemorySharingList()
  const topSubjectsResult = useTopSubjects()
  const search = useUnifiedMemorySearch()
  const { user } = useAuth()
  const isWidescreen = useMediaQuery("(min-width: 1280px)")

  const [title, setTitle] = createSignal("")
  const [subjects, setSubjects] = createSignal<ThoughtTrainSeedItem[]>([])
  const [memories, setMemories] = createSignal<ThoughtTrainSeedItem[]>([])
  const [notes, setNotes] = createSignal<ThoughtTrainSeedItem[]>([])
  const [isSaving, setIsSaving] = createSignal(false)
  const [searchTerm, setSearchTerm] = createSignal("")
  const [noteText, setNoteText] = createSignal("")
  const [isLoadingItems, setIsLoadingItems] = createSignal(false)
  // Track the thought_train_id for editing (to add/remove items via v4 API)
  const [thoughtTrainId, setThoughtTrainId] = createSignal<number | null>(null)
  // Track original item IDs for deletion
  const [originalItemIds, setOriginalItemIds] = createSignal<
    Map<string, number>
  >(new Map())

  const [isFriendMode, setIsFriendMode] = createSignal(false)
  const [selectedFriendUid, setSelectedFriendUid] = createSignal<string | null>(
    null
  )

  const isEditing = () => !!editingSession()
  const allItems = () => [...subjects(), ...memories(), ...notes()]
  const hasSelected = () => subjects().length > 0 || memories().length > 0

  // Friends with approved memory sharing
  const friendsWithMemoryAccess = createMemo(() => {
    if (friendsQuery.isLoading || memorySharingQuery.isLoading) return []
    const friends = (friendsQuery.data ?? []).filter(
      (f) => f.status === "accepted"
    )
    const shares = (memorySharingQuery.data ?? []).filter(
      (ms) => ms.status === "approved"
    )
    const uid = user()?.uid
    if (!uid) return []

    return friends.filter((f) => {
      const friendUid = f.user_id === uid ? f.friend_user_id : f.user_id
      return shares.some(
        (ms) =>
          (ms.requesterUid === uid && ms.targetUid === friendUid) ||
          (ms.targetUid === uid && ms.requesterUid === friendUid)
      )
    })
  })

  const getFriendName = (f: FriendshipResponse): string => {
    const uid = user()?.uid
    if (!uid) return "Unknown"
    return f.user_id === uid
      ? f.friend_username ||
          `${f.friend_first_name} ${f.friend_last_name}`.trim()
      : f.user_username || `${f.user_first_name} ${f.user_last_name}`.trim()
  }

  const getFriendUid = (f: FriendshipResponse): string | null => {
    const uid = user()?.uid
    if (!uid) return null
    return f.user_id === uid ? f.friend_user_id : f.user_id
  }

  // Load existing data when editing
  createEffect(() => {
    const session = editingSession()
    if (!session) {
      // Reset for new agent
      setTitle("")
      setSubjects([])
      setMemories([])
      setNotes([])
      setThoughtTrainId(null)
      setOriginalItemIds(new Map())
      setIsFriendMode(false)
      setSelectedFriendUid(null)
      return
    }

    setTitle(session.title || "")
    // Detect friend thread in edit mode
    if (session.metadata?.thread_type === "friend") {
      setIsFriendMode(true)
      setSelectedFriendUid(session.metadata.friend_uid ?? null)
    } else {
      setIsFriendMode(false)
      setSelectedFriendUid(null)
    }
    const ttId = session.metadata?.thought_train_id
    if (ttId) {
      setThoughtTrainId(ttId)
      loadThoughtTrainItems(ttId)
    }
  })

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
    const editing = isEditing()
    setIsSaving(true)
    try {
      if (editing) {
        const session = editingSession()!
        // Update title
        await updateThread(session.id, { title: title() || undefined })

        const uid = user()?.uid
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

        track("threads", {
          action: "update",
          context: allItems().length > 0 ? "seeded" : "title_only",
        })
        toast.success("Agent updated")
      } else if (isFriendMode() && selectedFriendUid()) {
        // Create friend thread
        const friend = friendsWithMemoryAccess().find(
          (f) => getFriendUid(f) === selectedFriendUid()
        )
        const friendName = friend ? getFriendName(friend) : "Friend"
        const newSession = await createFriendThread({
          friendUid: selectedFriendUid()!,
          friendUsername: friendName,
          title: title() || undefined,
        })
        setActiveThreadId(newSession.id)
        track("threads", { action: "create", context: "friend" })
        toast.success(`Friend thread with @${friendName} created`)
      } else {
        const newSession = await createThread({
          title: title() || undefined,
          thoughtTrainItems: allItems().length > 0 ? allItems() : undefined,
        })
        setActiveThreadId(newSession.id)
        track("threads", {
          action: "create",
          context: allItems().length > 0 ? "seeded" : "empty",
        })
        toast.success("Agent created")
      }
      handleClose()
      setTitle("")
      setSubjects([])
      setMemories([])
      setNotes([])
      setSearchTerm("")
      if (!editing) {
        focusMainInput()
      }
    } catch {
      toast.error(editing ? "Failed to update agent" : "Failed to create agent")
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
    const label = getMemoryLabel(m) || "Memory"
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
      title={isEditing() ? "Edit Agent" : "New Agent"}
      initialSize={{ width: 620, height: 740 }}
      fixedCentered={isWidescreen()}
    >
      <div class="flex flex-col gap-5 p-4 h-full overflow-y-auto">
        {/* Title */}
        <div class="space-y-1.5">
          <label class="text-sm font-medium">Agent name</label>
          <input
            type="text"
            placeholder="e.g. Resume Research, Career Chat..."
            value={title()}
            onInput={(e) => setTitle(e.currentTarget.value)}
            class="w-full px-3 py-2 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
          />
        </div>

        {/* Friend Thread toggle */}
        <Show when={!isEditing() && friendsWithMemoryAccess().length > 0}>
          <div class="space-y-2">
            <button
              type="button"
              onClick={() => {
                setIsFriendMode(!isFriendMode())
                if (!isFriendMode()) setSelectedFriendUid(null)
              }}
              class={cn(
                "flex items-center gap-2 px-3 py-2 rounded-md border text-sm transition-colors w-full text-left",
                isFriendMode()
                  ? "bg-teal-500/10 border-teal-500/30 text-teal-600 dark:text-teal-400"
                  : "bg-muted/30 border-border hover:bg-muted/60 text-muted-foreground"
              )}
              aria-pressed={isFriendMode()}
            >
              <Users class="h-4 w-4" />
              <span class="font-medium">Friend Thread</span>
              <Show when={isFriendMode()}>
                <Badge class="ml-auto text-[10px] bg-teal-500/20 text-teal-600 dark:text-teal-400 border-teal-500/30">
                  On
                </Badge>
              </Show>
            </button>
            <Show when={isFriendMode()}>
              <div class="space-y-1.5 pl-1">
                <span class="text-xs text-muted-foreground">
                  Select a friend with shared memories:
                </span>
                <div class="flex flex-wrap gap-1.5">
                  <For each={friendsWithMemoryAccess()}>
                    {(friend) => {
                      const friendUid = getFriendUid(friend)
                      const friendName = getFriendName(friend)
                      const isSelected = () => selectedFriendUid() === friendUid
                      return (
                        <button
                          onClick={() => setSelectedFriendUid(friendUid)}
                          class={cn(
                            "flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors",
                            isSelected()
                              ? "bg-teal-500/15 text-teal-600 dark:text-teal-400 border-teal-500/30"
                              : "bg-muted/50 text-muted-foreground border-border hover:bg-muted"
                          )}
                        >
                          <Users class="h-3 w-3" />@{friendName}
                        </button>
                      )
                    }}
                  </For>
                </div>
              </div>
            </Show>
          </div>
        </Show>

        {/* Loading state for edit mode */}
        <Show when={isLoadingItems()}>
          <div class="flex items-center gap-2 text-xs text-muted-foreground py-2 px-1">
            <div class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
            Loading agent context...
          </div>
        </Show>

        {/* Seed Context */}
        <Show when={!isLoadingItems()}>
          <div class="space-y-3">
            {/* Section header */}
            <div class="flex items-center gap-2">
              <div class="h-px flex-1 bg-border" />
              <span class="text-xs font-medium text-muted-foreground uppercase tracking-wider px-1">
                Seed Context
              </span>
              <div class="h-px flex-1 bg-border" />
            </div>
            <p class="text-xs text-muted-foreground -mt-1">
              Prime this agent with relevant subjects, memories, or notes from
              your knowledge base.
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
                        aria-label={`Remove subject ${item.label}`}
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
                        aria-label={`Remove memory ${item.label}`}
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
                placeholder="Search subjects or memories..."
                value={searchTerm()}
                onInput={(e) => setSearchTerm(e.currentTarget.value)}
                class="w-full pl-8 pr-3 py-2 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
              />
              <Show when={searchTerm()}>
                <button
                  onClick={() => setSearchTerm("")}
                  class="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                  aria-label="Clear search"
                >
                  <X class="h-3.5 w-3.5" />
                </button>
              </Show>
            </div>

            {/* No search: top subjects */}
            <Show when={!searchTerm()}>
              <div class="space-y-2">
                <div class="flex items-center gap-1.5">
                  <Lightbulb class="h-3.5 w-3.5 text-amber-500" />
                  <span class="text-xs font-medium text-muted-foreground">
                    Your top subjects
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

            {/* Search results */}
            <Show when={searchTerm().length >= 2}>
              <Show
                when={!search.isSearching}
                fallback={
                  <div class="flex items-center gap-2 text-xs text-muted-foreground py-2 px-1">
                    <div class="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                    Searching...
                  </div>
                }
              >
                <Show
                  when={
                    search.subjects.length > 0 || search.memories.length > 0
                  }
                  fallback={
                    <p class="text-xs text-muted-foreground py-2 text-center">
                      No results for "{searchTerm()}"
                    </p>
                  }
                >
                  <div class="rounded-lg border border-border/60 overflow-hidden">
                    {/* Subject results */}
                    <Show when={search.subjects.length > 0}>
                      <div class="p-3 space-y-2">
                        <div class="flex items-center gap-1.5">
                          <Lightbulb class="h-3 w-3 text-amber-500" />
                          <span class="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                            Subjects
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
                        search.subjects.length > 0 && search.memories.length > 0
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
                            Memories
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
                                        Memory from{" "}
                                        {detail()?.timestampFormatted ||
                                          "unknown date"}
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
                </Show>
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
                  Notes
                </span>
              </div>
              <div class="h-px flex-1 bg-border" />
            </div>
            <p class="text-xs text-muted-foreground">
              Add free-form context or instructions for this agent.
            </p>
            <div class="flex gap-2">
              <input
                type="text"
                placeholder="e.g. Focus on my work experience in SF..."
                value={noteText()}
                onInput={(e) => setNoteText(e.currentTarget.value)}
                onKeyDown={(e) => e.key === "Enter" && addNote()}
                class="flex-1 px-3 py-2 rounded-md border border-input bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
              />
              <Button variant="outline" size="sm" onClick={addNote}>
                Add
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
                        aria-label={`Remove note ${item.label}`}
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
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={isSaving()}>
            {isSaving()
              ? isEditing()
                ? "Saving..."
                : "Creating..."
              : isEditing()
                ? "Save Changes"
                : "Create Agent"}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
