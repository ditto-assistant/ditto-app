import {
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Plus,
  Target,
  Trash2,
  X,
} from "lucide-solid"
import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import { type Goal } from "@/api/goals"
import Modal from "@/components/modals/Modal"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  useCreateGoal,
  useDeleteGoal,
  useGoals,
  useSwapGoalPriorities,
  useUpdateGoal,
} from "@/hooks/useGoals"
import { ModalId } from "@/hooks/useModal"

// Re-export Goal type so existing consumers can import from here
export type { Goal }

// ============================================================================
// GoalsModal
// ============================================================================

/**
 * GoalsModal - Goal tracking overlay accessible from Ditto menu
 *
 * Goals are stored in the backend (SQLite via Turso) and piped to the conversation
 * context so Ditto can reference and support user goals.
 *
 * Features:
 * - Add / edit / delete goals
 * - Mark complete/incomplete
 * - Reorder via up/down controls
 * - 10-goal cap (keeps context piping manageable)
 */
const GoalsModal: Component = () => {
  const goalsQuery = useGoals()
  const createGoal = useCreateGoal()
  const updateGoal = useUpdateGoal()
  const deleteGoal = useDeleteGoal()
  const swapPriorities = useSwapGoalPriorities()

  const [newGoalText, setNewGoalText] = createSignal("")
  const [editingId, setEditingId] = createSignal<number | null>(null)
  const [editText, setEditText] = createSignal("")

  const goals = createMemo(() => {
    if (goalsQuery.isLoading) return []
    return goalsQuery.data ?? []
  })

  const activeGoals = createMemo(() =>
    goals()
      .filter((g) => !g.completed)
      .sort((a, b) => a.priority - b.priority)
  )

  const completedGoals = createMemo(() =>
    goals()
      .filter((g) => g.completed)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
  )

  const canAddMore = createMemo(() => activeGoals().length < 10)

  const isPending = createMemo(
    () =>
      createGoal.isPending ||
      updateGoal.isPending ||
      deleteGoal.isPending ||
      swapPriorities.isPending
  )

  const addGoal = () => {
    const text = newGoalText().trim()
    if (!text || !canAddMore()) return
    createGoal.mutate(text)
    setNewGoalText("")
  }

  const toggleComplete = (goal: Goal) => {
    updateGoal.mutate({
      goalId: goal.id,
      updates: { completed: !goal.completed },
    })
  }

  const handleDeleteGoal = (goalId: number) => {
    deleteGoal.mutate(goalId)
  }

  const startEdit = (goal: Goal) => {
    setEditingId(goal.id)
    setEditText(goal.text)
  }

  const saveEdit = (id: number) => {
    const text = editText().trim()
    if (!text) return
    updateGoal.mutate({ goalId: id, updates: { text } })
    setEditingId(null)
    setEditText("")
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditText("")
  }

  const movePriority = (goal: Goal, direction: "up" | "down") => {
    const sorted = activeGoals()
    const idx = sorted.findIndex((g) => g.id === goal.id)
    if (direction === "up" && idx === 0) return
    if (direction === "down" && idx === sorted.length - 1) return

    const swapIdx = direction === "up" ? idx - 1 : idx + 1
    swapPriorities.mutate({
      goalId1: sorted[idx].id,
      goalId2: sorted[swapIdx].id,
    })
  }

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") addGoal()
  }

  const handleEditKeyDown = (e: KeyboardEvent, id: number) => {
    if (e.key === "Enter") saveEdit(id)
    if (e.key === "Escape") cancelEdit()
  }

  return (
    <Modal
      id={ModalId.goals}
      title="Goals"
      icon={<Target class="h-5 w-5 text-emerald-400" />}
      useGradientTitle
    >
      <div class="flex flex-col gap-4 p-4 h-full overflow-y-auto">
        {/* Add goal input */}
        <div class="flex flex-col gap-1">
          <div class="flex gap-2">
            <Input
              placeholder={
                canAddMore()
                  ? "Add a new goal..."
                  : "10 active goals max — complete some first"
              }
              value={newGoalText()}
              onInput={(e) => setNewGoalText(e.currentTarget.value)}
              onKeyDown={handleKeyDown}
              disabled={!canAddMore() || isPending()}
              class="flex-1 text-sm"
              aria-label="New goal text"
            />
            <Button
              onClick={addGoal}
              disabled={
                !newGoalText().trim() || !canAddMore() || createGoal.isPending
              }
              size="sm"
              class="shrink-0 gap-1"
              aria-label="Add goal"
            >
              <Show
                when={createGoal.isPending}
                fallback={<Plus class="h-4 w-4" />}
              >
                <Loader2 class="h-4 w-4 animate-spin" />
              </Show>
              Add
            </Button>
          </div>
          <p class="text-xs text-muted-foreground">
            {activeGoals().length}/10 active goals — Ditto keeps your top 10 in
            context
          </p>
        </div>

        {/* Loading state */}
        <Show when={goalsQuery.isLoading}>
          <div class="flex items-center justify-center py-8 gap-2 text-muted-foreground">
            <Loader2 class="h-5 w-5 animate-spin" />
            <span class="text-sm">Loading goals…</span>
          </div>
        </Show>

        {/* Active goals */}
        <Show when={!goalsQuery.isLoading && activeGoals().length > 0}>
          <section aria-label="Active goals">
            <h3 class="text-sm font-semibold text-foreground mb-2">
              Active Goals
            </h3>
            <ul class="flex flex-col gap-2" role="list">
              <For each={activeGoals()}>
                {(goal, index) => (
                  <li
                    class="flex items-start gap-2 p-3 rounded-lg bg-muted/40 border border-border/50 group"
                    role="listitem"
                  >
                    {/* Complete checkbox */}
                    <button
                      onClick={() => toggleComplete(goal)}
                      disabled={isPending()}
                      class="mt-0.5 shrink-0 h-5 w-5 rounded-full border-2 border-emerald-500 flex items-center justify-center hover:bg-emerald-500/20 transition-colors disabled:opacity-50"
                      aria-label={`Mark "${goal.text}" as complete`}
                    >
                      <span class="sr-only">Mark complete</span>
                    </button>

                    {/* Goal text / edit field */}
                    <div class="flex-1 min-w-0">
                      <Show
                        when={editingId() === goal.id}
                        fallback={
                          <button
                            class="text-sm text-left w-full break-words hover:text-emerald-400 transition-colors"
                            onClick={() => startEdit(goal)}
                            aria-label={`Edit goal: ${goal.text}`}
                          >
                            {goal.text}
                          </button>
                        }
                      >
                        <div class="flex gap-2">
                          <Input
                            value={editText()}
                            onInput={(e) => setEditText(e.currentTarget.value)}
                            onKeyDown={(e) => handleEditKeyDown(e, goal.id)}
                            class="flex-1 h-7 text-sm"
                            autofocus
                            aria-label="Edit goal text"
                          />
                          <Button
                            size="sm"
                            onClick={() => saveEdit(goal.id)}
                            disabled={updateGoal.isPending}
                            class="h-7 px-2"
                            aria-label="Save edit"
                          >
                            <Show
                              when={updateGoal.isPending}
                              fallback={<Check class="h-3 w-3" />}
                            >
                              <Loader2 class="h-3 w-3 animate-spin" />
                            </Show>
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={cancelEdit}
                            class="h-7 px-2"
                            aria-label="Cancel edit"
                          >
                            <X class="h-3 w-3" />
                          </Button>
                        </div>
                      </Show>
                    </div>

                    {/* Priority controls + delete */}
                    {/* sm:opacity-0 = always visible on mobile (no hover state), hidden until hover on desktop */}
                    <div class="flex flex-col items-center gap-0.5 sm:opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                      <button
                        onClick={() => movePriority(goal, "up")}
                        disabled={index() === 0 || isPending()}
                        class="h-5 w-5 flex items-center justify-center rounded hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed"
                        aria-label="Move goal up"
                      >
                        <ChevronUp class="h-3 w-3" />
                      </button>
                      <button
                        onClick={() => movePriority(goal, "down")}
                        disabled={
                          index() === activeGoals().length - 1 || isPending()
                        }
                        class="h-5 w-5 flex items-center justify-center rounded hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed"
                        aria-label="Move goal down"
                      >
                        <ChevronDown class="h-3 w-3" />
                      </button>
                    </div>
                    <button
                      onClick={() => handleDeleteGoal(goal.id)}
                      disabled={isPending()}
                      class="mt-0.5 h-5 w-5 shrink-0 flex items-center justify-center rounded hover:bg-destructive/20 text-muted-foreground hover:text-destructive transition-colors sm:opacity-0 group-hover:opacity-100 focus:opacity-100 disabled:opacity-30"
                      aria-label={`Delete goal: ${goal.text}`}
                    >
                      <Trash2 class="h-3 w-3" />
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </section>
        </Show>

        {/* Completed goals */}
        <Show when={!goalsQuery.isLoading && completedGoals().length > 0}>
          <section aria-label="Completed goals">
            <h3 class="text-sm font-semibold text-muted-foreground mb-2">
              Completed
            </h3>
            <ul class="flex flex-col gap-2" role="list">
              <For each={completedGoals()}>
                {(goal) => (
                  <li
                    class="flex items-center gap-2 p-3 rounded-lg bg-muted/20 border border-border/30 group opacity-60"
                    role="listitem"
                  >
                    <button
                      onClick={() => toggleComplete(goal)}
                      disabled={isPending()}
                      class="shrink-0 h-5 w-5 rounded-full bg-emerald-500 flex items-center justify-center hover:bg-emerald-600 transition-colors disabled:opacity-50"
                      aria-label={`Mark "${goal.text}" as active`}
                    >
                      <Check class="h-3 w-3 text-white" />
                    </button>
                    <span class="flex-1 text-sm line-through text-muted-foreground break-words">
                      {goal.text}
                    </span>
                    <button
                      onClick={() => handleDeleteGoal(goal.id)}
                      disabled={isPending()}
                      class="h-5 w-5 shrink-0 flex items-center justify-center rounded hover:bg-destructive/20 text-muted-foreground hover:text-destructive transition-colors sm:opacity-0 group-hover:opacity-100 focus:opacity-100 disabled:opacity-30"
                      aria-label={`Delete goal: ${goal.text}`}
                    >
                      <Trash2 class="h-3 w-3" />
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </section>
        </Show>

        {/* Empty state */}
        <Show when={!goalsQuery.isLoading && goals().length === 0}>
          <div class="flex flex-col items-center justify-center py-12 text-center gap-3">
            <Target class="h-12 w-12 text-muted-foreground/40" />
            <p class="text-sm text-muted-foreground">
              No goals yet. Add something you're working toward —
              <br />
              Ditto will keep them in mind during your conversations.
            </p>
          </div>
        </Show>
      </div>
    </Modal>
  )
}

export default GoalsModal

// getGoalsContext has moved to @/api/goals
// Re-export for backwards compatibility while callers migrate their imports
export { getGoalsContext } from "@/api/goals"
