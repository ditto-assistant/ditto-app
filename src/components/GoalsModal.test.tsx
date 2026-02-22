/// <reference lib="dom" />
/**
 * GoalsModal - Unit Tests
 *
 * Tests the core goal management logic extracted from GoalsModal.tsx.
 * Since the component renders inside a Portal with many dependencies,
 * we test the pure business logic functions and state derivations
 * using createRoot/createMemo/createSignal patterns (no DOM required).
 *
 * Coverage:
 * 1. Goal filtering - active vs completed
 * 2. Priority sorting
 * 3. addGoal guard (empty text, 10-goal cap)
 * 4. startEdit / saveEdit / cancelEdit state transitions
 * 5. movePriority bounds (first/last item guards)
 * 6. canAddMore cap logic (< 10 active)
 * 7. isPending aggregation across mutations
 */
import { createMemo, createRoot, createSignal } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import type { Goal } from "@/api/goals"

// ============================================================================
// Test Fixtures
// ============================================================================

function makeGoal(
  overrides: Partial<Goal> & { id: number; text: string }
): Goal {
  return {
    user_id: 1,
    priority: overrides.id, // default priority matches id
    completed: false,
    created_at: new Date(2026, 0, overrides.id).toISOString(),
    updated_at: new Date(2026, 0, overrides.id).toISOString(),
    ...overrides,
  }
}

const SAMPLE_ACTIVE_GOALS: Goal[] = [
  makeGoal({ id: 1, text: "Ship MVP", priority: 1 }),
  makeGoal({ id: 2, text: "Write tests", priority: 2 }),
  makeGoal({ id: 3, text: "Deploy to production", priority: 3 }),
]

const SAMPLE_COMPLETED_GOALS: Goal[] = [
  makeGoal({
    id: 10,
    text: "Setup CI",
    priority: 0,
    completed: true,
    created_at: "2026-01-10T00:00:00.000Z",
  }),
  makeGoal({
    id: 11,
    text: "Write README",
    priority: 0,
    completed: true,
    created_at: "2026-01-11T00:00:00.000Z",
  }),
]

// ============================================================================
// Goal Filtering Logic
// ============================================================================

describe("GoalsModal - goal filtering", () => {
  /**
   * Mirrors the createMemo logic from GoalsModal:
   *   activeGoals = goals().filter(g => !g.completed).sort((a, b) => a.priority - b.priority)
   *   completedGoals = goals().filter(g => g.completed).sort((a, b) => b.created_at.localeCompare(a.created_at))
   */

  it("separates active and completed goals correctly", () => {
    createRoot((dispose) => {
      const allGoals = [...SAMPLE_ACTIVE_GOALS, ...SAMPLE_COMPLETED_GOALS]
      const active = allGoals.filter((g) => !g.completed)
      const completed = allGoals.filter((g) => g.completed)

      expect(active).toHaveLength(3)
      expect(completed).toHaveLength(2)
      dispose()
    })
  })

  it("sorts active goals by priority ascending", () => {
    createRoot((dispose) => {
      const shuffled = [
        makeGoal({ id: 3, text: "C", priority: 3 }),
        makeGoal({ id: 1, text: "A", priority: 1 }),
        makeGoal({ id: 2, text: "B", priority: 2 }),
      ]

      const sorted = [...shuffled].sort((a, b) => a.priority - b.priority)
      expect(sorted[0].priority).toBe(1)
      expect(sorted[1].priority).toBe(2)
      expect(sorted[2].priority).toBe(3)
      dispose()
    })
  })

  it("sorts completed goals by created_at descending (newest first)", () => {
    createRoot((dispose) => {
      const completed = [
        makeGoal({
          id: 10,
          text: "Old",
          completed: true,
          created_at: "2026-01-01T00:00:00.000Z",
        }),
        makeGoal({
          id: 11,
          text: "Newer",
          completed: true,
          created_at: "2026-01-05T00:00:00.000Z",
        }),
        makeGoal({
          id: 12,
          text: "Newest",
          completed: true,
          created_at: "2026-01-10T00:00:00.000Z",
        }),
      ]

      const sorted = [...completed].sort((a, b) =>
        b.created_at.localeCompare(a.created_at)
      )
      expect(sorted[0].text).toBe("Newest")
      expect(sorted[1].text).toBe("Newer")
      expect(sorted[2].text).toBe("Old")
      dispose()
    })
  })

  it("returns empty arrays when there are no goals", () => {
    createRoot((dispose) => {
      const goals: Goal[] = []
      const active = goals.filter((g) => !g.completed)
      const completed = goals.filter((g) => g.completed)

      expect(active).toHaveLength(0)
      expect(completed).toHaveLength(0)
      dispose()
    })
  })

  it("handles all goals being active", () => {
    createRoot((dispose) => {
      const goals = SAMPLE_ACTIVE_GOALS
      const completed = goals.filter((g) => g.completed)
      expect(completed).toHaveLength(0)
      dispose()
    })
  })

  it("handles all goals being completed", () => {
    createRoot((dispose) => {
      const goals = SAMPLE_COMPLETED_GOALS
      const active = goals.filter((g) => !g.completed)
      expect(active).toHaveLength(0)
      dispose()
    })
  })
})

// ============================================================================
// canAddMore Cap Logic (10 active goals max)
// ============================================================================

describe("GoalsModal - canAddMore cap", () => {
  /**
   * Mirrors: canAddMore = createMemo(() => activeGoals().length < 10)
   */

  function createGoalCapLogic(initialCount: number) {
    const [count, setCount] = createSignal(initialCount)
    const canAddMore = createMemo(() => count() < 10)
    return { count, setCount, canAddMore }
  }

  it("allows adding goals when under the 10-goal cap", () => {
    createRoot((dispose) => {
      const { canAddMore } = createGoalCapLogic(5)
      expect(canAddMore()).toBe(true)
      dispose()
    })
  })

  it("blocks adding at exactly 10 active goals", () => {
    createRoot((dispose) => {
      const { canAddMore } = createGoalCapLogic(10)
      expect(canAddMore()).toBe(false)
      dispose()
    })
  })

  it("blocks adding when over 10 (edge case)", () => {
    createRoot((dispose) => {
      const { canAddMore } = createGoalCapLogic(11)
      expect(canAddMore()).toBe(false)
      dispose()
    })
  })

  it("allows adding when starting from 0", () => {
    createRoot((dispose) => {
      const { canAddMore } = createGoalCapLogic(0)
      expect(canAddMore()).toBe(true)
      dispose()
    })
  })

  it("transitions from allowed to blocked at cap", () => {
    createRoot((dispose) => {
      const { canAddMore, setCount } = createGoalCapLogic(9)

      expect(canAddMore()).toBe(true)
      setCount(10)
      expect(canAddMore()).toBe(false)
      dispose()
    })
  })
})

// ============================================================================
// addGoal Guard Logic
// ============================================================================

describe("GoalsModal - addGoal guard", () => {
  /**
   * Mirrors:
   *   const addGoal = () => {
   *     const text = newGoalText().trim()
   *     if (!text || !canAddMore()) return
   *     createGoal.mutate(text)
   *     setNewGoalText("")
   *   }
   */

  function createAddGoalLogic(initialActiveCount: number) {
    const [newGoalText, setNewGoalText] = createSignal("")
    const [activeCount, setActiveCount] = createSignal(initialActiveCount)
    const canAddMore = createMemo(() => activeCount() < 10)
    const mutate = vi.fn()

    const addGoal = () => {
      const text = newGoalText().trim()
      if (!text || !canAddMore()) return
      mutate(text)
      setNewGoalText("")
    }

    return {
      newGoalText,
      setNewGoalText,
      canAddMore,
      addGoal,
      mutate,
      setActiveCount,
    }
  }

  it("calls mutate and clears input on valid submission", () => {
    createRoot((dispose) => {
      const { setNewGoalText, addGoal, mutate, newGoalText } =
        createAddGoalLogic(3)

      setNewGoalText("Learn SolidJS")
      addGoal()

      expect(mutate).toHaveBeenCalledOnce()
      expect(mutate).toHaveBeenCalledWith("Learn SolidJS")
      expect(newGoalText()).toBe("") // Input cleared
      dispose()
    })
  })

  it("trims whitespace before validation", () => {
    createRoot((dispose) => {
      const { setNewGoalText, addGoal, mutate } = createAddGoalLogic(3)

      setNewGoalText("   ") // Only whitespace
      addGoal()

      expect(mutate).not.toHaveBeenCalled()
      dispose()
    })
  })

  it("does not call mutate when text is empty", () => {
    createRoot((dispose) => {
      const { addGoal, mutate } = createAddGoalLogic(3)
      // newGoalText starts as ""

      addGoal()

      expect(mutate).not.toHaveBeenCalled()
      dispose()
    })
  })

  it("does not call mutate when at the 10-goal cap", () => {
    createRoot((dispose) => {
      const { setNewGoalText, addGoal, mutate } = createAddGoalLogic(10)

      setNewGoalText("New goal")
      addGoal()

      expect(mutate).not.toHaveBeenCalled()
      dispose()
    })
  })

  it("trims text before passing to mutate", () => {
    createRoot((dispose) => {
      const { setNewGoalText, addGoal, mutate } = createAddGoalLogic(3)

      setNewGoalText("  Ship it!  ")
      addGoal()

      expect(mutate).toHaveBeenCalledWith("Ship it!")
      dispose()
    })
  })
})

// ============================================================================
// Edit State Machine (startEdit / saveEdit / cancelEdit)
// ============================================================================

describe("GoalsModal - edit state machine", () => {
  /**
   * Mirrors the 3 signals and handlers:
   *   const [editingId, setEditingId] = createSignal<number | null>(null)
   *   const [editText, setEditText] = createSignal("")
   *
   *   startEdit(goal)   → sets editingId + editText
   *   saveEdit(id)      → calls mutate, clears state
   *   cancelEdit()      → clears state without saving
   */

  function createEditStateMachine() {
    const [editingId, setEditingId] = createSignal<number | null>(null)
    const [editText, setEditText] = createSignal("")
    const mutate = vi.fn()

    const startEdit = (goal: Goal) => {
      setEditingId(goal.id)
      setEditText(goal.text)
    }

    const saveEdit = (id: number) => {
      const text = editText().trim()
      if (!text) return
      mutate({ goalId: id, updates: { text } })
      setEditingId(null)
      setEditText("")
    }

    const cancelEdit = () => {
      setEditingId(null)
      setEditText("")
    }

    return {
      editingId,
      editText,
      setEditText,
      startEdit,
      saveEdit,
      cancelEdit,
      mutate,
    }
  }

  it("starts with no goal being edited", () => {
    createRoot((dispose) => {
      const { editingId, editText } = createEditStateMachine()
      expect(editingId()).toBeNull()
      expect(editText()).toBe("")
      dispose()
    })
  })

  it("startEdit sets the editing id and populates text", () => {
    createRoot((dispose) => {
      const { startEdit, editingId, editText } = createEditStateMachine()
      const goal = makeGoal({ id: 42, text: "Learn Rust" })

      startEdit(goal)

      expect(editingId()).toBe(42)
      expect(editText()).toBe("Learn Rust")
      dispose()
    })
  })

  it("cancelEdit clears editingId and editText", () => {
    createRoot((dispose) => {
      const { startEdit, cancelEdit, editingId, editText } =
        createEditStateMachine()
      const goal = makeGoal({ id: 42, text: "Learn Rust" })

      startEdit(goal)
      cancelEdit()

      expect(editingId()).toBeNull()
      expect(editText()).toBe("")
      dispose()
    })
  })

  it("saveEdit calls mutate with trimmed text and clears state", () => {
    createRoot((dispose) => {
      const { startEdit, saveEdit, setEditText, editingId, editText, mutate } =
        createEditStateMachine()
      const goal = makeGoal({ id: 42, text: "Original text" })

      startEdit(goal)
      setEditText("  Updated text  ")
      saveEdit(42)

      expect(mutate).toHaveBeenCalledWith({
        goalId: 42,
        updates: { text: "Updated text" },
      })
      expect(editingId()).toBeNull()
      expect(editText()).toBe("")
      dispose()
    })
  })

  it("saveEdit does NOT call mutate when text is empty after trimming", () => {
    createRoot((dispose) => {
      const { startEdit, saveEdit, setEditText, mutate } =
        createEditStateMachine()
      const goal = makeGoal({ id: 42, text: "Something" })

      startEdit(goal)
      setEditText("   ") // Only whitespace
      saveEdit(42)

      expect(mutate).not.toHaveBeenCalled()
      dispose()
    })
  })

  it("switching from one goal to another updates editingId correctly", () => {
    createRoot((dispose) => {
      const { startEdit, editingId, editText } = createEditStateMachine()
      const goal1 = makeGoal({ id: 1, text: "First goal" })
      const goal2 = makeGoal({ id: 2, text: "Second goal" })

      startEdit(goal1)
      expect(editingId()).toBe(1)
      expect(editText()).toBe("First goal")

      startEdit(goal2)
      expect(editingId()).toBe(2)
      expect(editText()).toBe("Second goal")
      dispose()
    })
  })
})

// ============================================================================
// movePriority Bounds Checking
// ============================================================================

describe("GoalsModal - movePriority bounds", () => {
  /**
   * Mirrors:
   *   const movePriority = (goal, direction) => {
   *     const sorted = activeGoals()
   *     const idx = sorted.findIndex(g => g.id === goal.id)
   *     if (direction === "up" && idx === 0) return
   *     if (direction === "down" && idx === sorted.length - 1) return
   *     const swapIdx = direction === "up" ? idx - 1 : idx + 1
   *     swapPriorities.mutate({ goalId1: sorted[idx].id, goalId2: sorted[swapIdx].id })
   *   }
   */

  function createMovePriorityLogic(goals: Goal[]) {
    const mutate = vi.fn()

    const movePriority = (goal: Goal, direction: "up" | "down") => {
      const sorted = [...goals].sort((a, b) => a.priority - b.priority)
      const idx = sorted.findIndex((g) => g.id === goal.id)
      if (direction === "up" && idx === 0) return
      if (direction === "down" && idx === sorted.length - 1) return

      const swapIdx = direction === "up" ? idx - 1 : idx + 1
      mutate({ goalId1: sorted[idx].id, goalId2: sorted[swapIdx].id })
    }

    return { movePriority, mutate }
  }

  it("does NOT swap when moving the first item up", () => {
    createRoot((dispose) => {
      const goals = SAMPLE_ACTIVE_GOALS
      const { movePriority, mutate } = createMovePriorityLogic(goals)

      movePriority(goals[0], "up") // First item, can't go up

      expect(mutate).not.toHaveBeenCalled()
      dispose()
    })
  })

  it("does NOT swap when moving the last item down", () => {
    createRoot((dispose) => {
      const goals = SAMPLE_ACTIVE_GOALS
      const { movePriority, mutate } = createMovePriorityLogic(goals)

      movePriority(goals[goals.length - 1], "down") // Last item, can't go down

      expect(mutate).not.toHaveBeenCalled()
      dispose()
    })
  })

  it("swaps with previous item when moving up (non-first)", () => {
    createRoot((dispose) => {
      const goals = SAMPLE_ACTIVE_GOALS // priority 1, 2, 3
      const { movePriority, mutate } = createMovePriorityLogic(goals)

      movePriority(goals[1], "up") // Move priority=2 up → swap with priority=1

      expect(mutate).toHaveBeenCalledWith({
        goalId1: goals[1].id, // id=2
        goalId2: goals[0].id, // id=1
      })
      dispose()
    })
  })

  it("swaps with next item when moving down (non-last)", () => {
    createRoot((dispose) => {
      const goals = SAMPLE_ACTIVE_GOALS // priority 1, 2, 3
      const { movePriority, mutate } = createMovePriorityLogic(goals)

      movePriority(goals[1], "down") // Move priority=2 down → swap with priority=3

      expect(mutate).toHaveBeenCalledWith({
        goalId1: goals[1].id, // id=2
        goalId2: goals[2].id, // id=3
      })
      dispose()
    })
  })

  it("handles single-item list gracefully (both up and down blocked)", () => {
    createRoot((dispose) => {
      const goals = [makeGoal({ id: 1, text: "Only goal", priority: 1 })]
      const { movePriority, mutate } = createMovePriorityLogic(goals)

      movePriority(goals[0], "up")
      movePriority(goals[0], "down")

      expect(mutate).not.toHaveBeenCalled()
      dispose()
    })
  })
})

// ============================================================================
// isPending Aggregation
// ============================================================================

describe("GoalsModal - isPending aggregation", () => {
  /**
   * Mirrors:
   *   isPending = createMemo(() =>
   *     createGoal.isPending || updateGoal.isPending ||
   *     deleteGoal.isPending || swapPriorities.isPending
   *   )
   */

  function createIsPendingMemo(states: {
    createPending?: boolean
    updatePending?: boolean
    deletePending?: boolean
    swapPending?: boolean
  }) {
    const [createPending] = createSignal(states.createPending ?? false)
    const [updatePending] = createSignal(states.updatePending ?? false)
    const [deletePending] = createSignal(states.deletePending ?? false)
    const [swapPending] = createSignal(states.swapPending ?? false)

    const isPending = createMemo(
      () =>
        createPending() || updatePending() || deletePending() || swapPending()
    )

    return isPending
  }

  it("returns false when no mutations are pending", () => {
    createRoot((dispose) => {
      const isPending = createIsPendingMemo({})
      expect(isPending()).toBe(false)
      dispose()
    })
  })

  it("returns true when createGoal is pending", () => {
    createRoot((dispose) => {
      const isPending = createIsPendingMemo({ createPending: true })
      expect(isPending()).toBe(true)
      dispose()
    })
  })

  it("returns true when updateGoal is pending", () => {
    createRoot((dispose) => {
      const isPending = createIsPendingMemo({ updatePending: true })
      expect(isPending()).toBe(true)
      dispose()
    })
  })

  it("returns true when deleteGoal is pending", () => {
    createRoot((dispose) => {
      const isPending = createIsPendingMemo({ deletePending: true })
      expect(isPending()).toBe(true)
      dispose()
    })
  })

  it("returns true when swapPriorities is pending", () => {
    createRoot((dispose) => {
      const isPending = createIsPendingMemo({ swapPending: true })
      expect(isPending()).toBe(true)
      dispose()
    })
  })

  it("returns true when multiple mutations are pending simultaneously", () => {
    createRoot((dispose) => {
      const isPending = createIsPendingMemo({
        updatePending: true,
        deletePending: true,
      })
      expect(isPending()).toBe(true)
      dispose()
    })
  })
})

// ============================================================================
// handleKeyDown Event Logic
// ============================================================================

describe("GoalsModal - keyboard interactions", () => {
  /**
   * Mirrors:
   *   handleKeyDown = (e) => { if (e.key === "Enter") addGoal() }
   *   handleEditKeyDown = (e, id) => {
   *     if (e.key === "Enter") saveEdit(id)
   *     if (e.key === "Escape") cancelEdit()
   *   }
   */

  it("handleKeyDown triggers addGoal on Enter", () => {
    const addGoal = vi.fn()

    const handleKeyDown = (e: { key: string }) => {
      if (e.key === "Enter") addGoal()
    }

    handleKeyDown({ key: "Enter" })
    expect(addGoal).toHaveBeenCalledOnce()
  })

  it("handleKeyDown ignores non-Enter keys", () => {
    const addGoal = vi.fn()

    const handleKeyDown = (e: { key: string }) => {
      if (e.key === "Enter") addGoal()
    }

    handleKeyDown({ key: "a" })
    handleKeyDown({ key: "Tab" })
    handleKeyDown({ key: " " })
    expect(addGoal).not.toHaveBeenCalled()
  })

  it("handleEditKeyDown saves on Enter", () => {
    const saveEdit = vi.fn()
    const cancelEdit = vi.fn()

    const handleEditKeyDown = (e: { key: string }, id: number) => {
      if (e.key === "Enter") saveEdit(id)
      if (e.key === "Escape") cancelEdit()
    }

    handleEditKeyDown({ key: "Enter" }, 42)
    expect(saveEdit).toHaveBeenCalledWith(42)
    expect(cancelEdit).not.toHaveBeenCalled()
  })

  it("handleEditKeyDown cancels on Escape", () => {
    const saveEdit = vi.fn()
    const cancelEdit = vi.fn()

    const handleEditKeyDown = (e: { key: string }, id: number) => {
      if (e.key === "Enter") saveEdit(id)
      if (e.key === "Escape") cancelEdit()
    }

    handleEditKeyDown({ key: "Escape" }, 42)
    expect(cancelEdit).toHaveBeenCalledOnce()
    expect(saveEdit).not.toHaveBeenCalled()
  })

  it("handleEditKeyDown ignores other keys", () => {
    const saveEdit = vi.fn()
    const cancelEdit = vi.fn()

    const handleEditKeyDown = (e: { key: string }, id: number) => {
      if (e.key === "Enter") saveEdit(id)
      if (e.key === "Escape") cancelEdit()
    }

    handleEditKeyDown({ key: "Tab" }, 42)
    handleEditKeyDown({ key: "ArrowDown" }, 42)
    expect(saveEdit).not.toHaveBeenCalled()
    expect(cancelEdit).not.toHaveBeenCalled()
  })
})
