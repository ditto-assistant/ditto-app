import {
  Check,
  ChevronDown,
  ChevronUp,
  Plus,
  Target,
  Trash2,
  X,
} from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  Show,
} from "solid-js"
import type { Goal } from "@/api/goals"
import {
  createGoal,
  deleteGoal,
  getGoals,
  swapGoalPriorities,
  updateGoal,
} from "@/api/goals"
import Modal from "@/components/modals/Modal"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ModalId } from "@/hooks/useModal"

// ============================================================================
// GoalsModal
// ============================================================================

/**
 * GoalsModal - Goal tracking overlay accessible from Ditto menu
 *
 * Stores goals in backend SQLite database via v4 API and pipes the most recent active goals
 * to the conversation context so Ditto can reference them.
 *
 * Features:
 * - Add / edit / delete goals
 * - Mark complete/incomplete
 * - Reorder via up/down controls (swaps priorities with adjacent goal)
 * - Server-side storage with proper authentication
 */
const GoalsModal: Component = () => {
  const [goals, { refetch }] = createResource(getGoals)
  const [newGoalText, setNewGoalText] = createSignal("")
  const [editingId, setEditingId] = createSignal<number | null>(null)
  const [editText, setEditText] = createSignal("")
  const [isSubmitting, setIsSubmitting] = createSignal(false)

  const allGoals = createMemo(() => goals()?.goals || [])

  const activeGoals = createMemo(() =>
    allGoals()
      .filter((g) => !g.completed)
      .sort((a, b) => a.priority - b.priority)
  )

  const completedGoals = createMemo(() =>
    allGoals()
      .filter((g) => g.completed)
      .sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      )
  )

  const canAddMore = createMemo(() => activeGoals().length < 10)

  const addGoal = async () => {
    const text = newGoalText().trim()
    if (!text || !canAddMore() || isSubmitting()) return

    setIsSubmitting(true)
    try {
      await createGoal({ text })
      setNewGoalText("")
      refetch()
    } catch (err) {
      console.error("Failed to create goal:", err)
    } finally {
      setIsSubmitting(false)
    }
  }

  const toggleComplete = async (goal: Goal) => {
    setIsSubmitting(true)
    try {
      await updateGoal(goal.id, { completed: !goal.completed })
      refetch()
    } catch (err) {
      console.error("Failed to toggle goal completion:", err)
    } finally {
      setIsSubmitting(false)
    }
  }

  const deleteGoalById = async (id: number) => {
    setIsSubmitting(true)
    try {
      await deleteGoal(id)
      refetch()
    } catch (err) {
      console.error("Failed to delete goal:", err)
    } finally {
      setIsSubmitting(false)
    }
  }

  const startEdit = (goal: Goal) => {
    setEditingId(goal.id)
    setEditText(goal.text)
  }

  const saveEdit = async (id: number) => {
    const text = editText().trim()
    if (!text || isSubmitting()) return

    setIsSubmitting(true)
    try {
      await updateGoal(id, { text })
      setEditingId(null)
      setEditText("")
      refetch()
    } catch (err) {
      console.error("Failed to update goal text:", err)
    } finally {
      setIsSubmitting(false)
    }
  }

  const cancelEdit = () => {
    setEditingId(null)
    setEditText("")
  }

  const movePriority = async (id: number, direction: "up" | "down") => {
    if (isSubmitting()) return

    const sorted = [...activeGoals()]
    const idx = sorted.findIndex((g) => g.id === id)
    if (direction === "up" && idx === 0) return
    if (direction === "down" && idx === sorted.length - 1) return

    const swapIdx = direction === "up" ? idx - 1 : idx + 1

    setIsSubmitting(true)
    try {
      await swapGoalPriorities(sorted[idx].id, sorted[swapIdx].id)
      refetch()
    } catch (err) {
      console.error("Failed to swap goal priorities:", err)
    } finally {
      setIsSubmitting(false)
    }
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
              disabled={!canAddMore() || isSubmitting()}
              class="flex-1 text-sm"
              aria-label="New goal text"
            />
            <Button
              onClick={addGoal}
              disabled={
                !newGoalText().trim() || !canAddMore() || isSubmitting()
              }
              size="sm"
              class="shrink-0 gap-1"
              aria-label="Add goal"
            >
              <Plus class="h-4 w-4" />
              Add
            </Button>
          </div>
          <p class="text-xs text-muted-foreground">
            {activeGoals().length}/10 active goals — Ditto keeps your top 10 in
            context
          </p>
        </div>

        {/* Active goals */}
        <Show when={activeGoals().length > 0}>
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
                      disabled={isSubmitting()}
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
                            disabled={isSubmitting()}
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
                            disabled={isSubmitting()}
                            class="flex-1 h-7 text-sm"
                            autofocus
                            aria-label="Edit goal text"
                          />
                          <Button
                            size="sm"
                            onClick={() => saveEdit(goal.id)}
                            disabled={isSubmitting()}
                            class="h-7 px-2"
                            aria-label="Save edit"
                          >
                            <Check class="h-3 w-3" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={cancelEdit}
                            disabled={isSubmitting()}
                            class="h-7 px-2"
                            aria-label="Cancel edit"
                          >
                            <X class="h-3 w-3" />
                          </Button>
                        </div>
                      </Show>
                    </div>

                    {/* Priority controls + delete */}
                    <div class="flex flex-col items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                      <button
                        onClick={() => movePriority(goal.id, "up")}
                        disabled={index() === 0 || isSubmitting()}
                        class="h-5 w-5 flex items-center justify-center rounded hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed"
                        aria-label="Move goal up"
                      >
                        <ChevronUp class="h-3 w-3" />
                      </button>
                      <button
                        onClick={() => movePriority(goal.id, "down")}
                        disabled={
                          index() === activeGoals().length - 1 || isSubmitting()
                        }
                        class="h-5 w-5 flex items-center justify-center rounded hover:bg-muted disabled:opacity-30 disabled:cursor-not-allowed"
                        aria-label="Move goal down"
                      >
                        <ChevronDown class="h-3 w-3" />
                      </button>
                    </div>
                    <button
                      onClick={() => deleteGoalById(goal.id)}
                      disabled={isSubmitting()}
                      class="mt-0.5 h-5 w-5 shrink-0 flex items-center justify-center rounded hover:bg-destructive/20 text-muted-foreground hover:text-destructive transition-colors opacity-0 group-hover:opacity-100 focus:opacity-100 disabled:opacity-50"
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
        <Show when={completedGoals().length > 0}>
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
                      disabled={isSubmitting()}
                      class="shrink-0 h-5 w-5 rounded-full bg-emerald-500 flex items-center justify-center hover:bg-emerald-600 transition-colors disabled:opacity-50"
                      aria-label={`Mark "${goal.text}" as active`}
                    >
                      <Check class="h-3 w-3 text-white" />
                    </button>
                    <span class="flex-1 text-sm line-through text-muted-foreground break-words">
                      {goal.text}
                    </span>
                    <button
                      onClick={() => deleteGoalById(goal.id)}
                      disabled={isSubmitting()}
                      class="h-5 w-5 shrink-0 flex items-center justify-center rounded hover:bg-destructive/20 text-muted-foreground hover:text-destructive transition-colors opacity-0 group-hover:opacity-100 focus:opacity-100 disabled:opacity-50"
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
        <Show when={!goals.loading && allGoals().length === 0}>
          <div class="flex flex-col items-center justify-center py-12 text-center gap-3">
            <Target class="h-12 w-12 text-muted-foreground/40" />
            <p class="text-sm text-muted-foreground">
              No goals yet. Add something you're working toward —
              <br />
              Ditto will keep them in mind during your conversations.
            </p>
          </div>
        </Show>

        {/* Loading state */}
        <Show when={goals.loading}>
          <div class="flex items-center justify-center py-12">
            <p class="text-sm text-muted-foreground">Loading goals...</p>
          </div>
        </Show>
      </div>
    </Modal>
  )
}

export default GoalsModal

// ============================================================================
// Exported helper: pipe top 10 active goals to LLM context
// ============================================================================

/**
 * Returns the top N active goals as a formatted string for LLM context injection.
 * Returns empty string if no goals exist.
 * NOTE: Now fetches from API instead of localStorage
 */
export async function getGoalsContext(maxGoals = 10): Promise<string> {
  try {
    const { goals } = await getGoals()
    const active = goals
      .filter((g) => !g.completed)
      .sort((a, b) => a.priority - b.priority)
      .slice(0, maxGoals)

    if (active.length === 0) return ""

    const list = active.map((g, i) => `${i + 1}. ${g.text}`).join("\n")
    return `User's current goals (remind them when relevant):\n${list}`
  } catch (err) {
    console.error("Failed to fetch goals context:", err)
    return ""
  }
}
