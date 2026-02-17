/**
 * Goals API - Local storage helpers for user goal tracking
 *
 * Goals are stored in localStorage under "ditto:goals" and piped to the LLM
 * on each prompt as context so Ditto can reference and support user goals.
 *
 * NOTE: This is intentionally localStorage-based for now (fast, offline-first).
 * Future: migrate to backend storage via /api/v4/users/{id}/goals
 */

// ============================================================================
// Types
// ============================================================================

export interface Goal {
  id: string
  text: string
  completed: boolean
  createdAt: number
  priority: number // lower = higher priority
}

// ============================================================================
// Constants
// ============================================================================

export const GOALS_STORAGE_KEY = "ditto:goals"
export const MAX_GOALS = 10

// ============================================================================
// Storage helpers
// ============================================================================

/**
 * Load all goals from localStorage. Returns empty array on error.
 */
export function loadGoals(): Goal[] {
  try {
    const raw = localStorage.getItem(GOALS_STORAGE_KEY)
    if (!raw) return []
    return JSON.parse(raw) as Goal[]
  } catch {
    return []
  }
}

/**
 * Persist goals to localStorage. No-op if storage is unavailable.
 */
export function saveGoals(goals: Goal[]): void {
  try {
    localStorage.setItem(GOALS_STORAGE_KEY, JSON.stringify(goals))
  } catch {
    // localStorage unavailable (private browsing, storage full, etc.)
  }
}

/**
 * Generate a unique goal ID.
 */
export function generateGoalId(): string {
  return `goal_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
}

// ============================================================================
// LLM context helpers
// ============================================================================

/**
 * Returns the top N active goals as a formatted string for LLM context injection.
 * Returns empty string if no active goals exist.
 *
 * Used by SendMessage to pipe user goals into each conversation turn,
 * so Ditto can reference and support them when relevant.
 */
export function getGoalsContext(maxGoals = MAX_GOALS): string {
  const goals = loadGoals()
  const active = goals
    .filter((g) => !g.completed)
    .sort((a, b) => a.priority - b.priority)
    .slice(0, maxGoals)

  if (active.length === 0) return ""

  const list = active.map((g, i) => `${i + 1}. ${g.text}`).join("\n")
  return `User's current goals (remind them when relevant):\n${list}`
}
