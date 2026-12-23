/// <reference lib="dom" />
/**
 * PersonalityAssessmentOverlay - Collapsible Cards State Tests
 *
 * Tests the core toggle state logic for independently collapsible cards.
 * This pattern uses createStore<boolean[]> for fine-grained reactivity.
 *
 * Key learnings documented in:
 * docs/reports/2026-01-11-solidjs-collapsible-cards-reactivity.md
 */
import { createRoot, flush, runWithOwner } from "solid-js"
import { createStore } from "solid-js"
import { describe, expect, it } from "vitest"

// ============================================================================
// Test the collapsible cards state pattern
// ============================================================================

describe("Collapsible Cards State Pattern", () => {
  /**
   * This tests the exact pattern used in PersonalityAssessmentOverlay:
   * - createStore<boolean[]> for fine-grained reactivity per index
   * - Path-based setter: setExpandedCards(index, fn)
   */
  function createCollapsibleState() {
    const [expandedCards, setExpandedCards] = createStore<boolean[]>([])

    const toggleCard = (index: number) => {
      runWithOwner(null, () => {
        setExpandedCards((cards) => {
          cards[index] = !cards[index]
        })
        flush()
      })
    }

    const isExpanded = (index: number) => expandedCards[index] === true

    return { expandedCards, toggleCard, isExpanded }
  }

  describe("initial state", () => {
    it("starts with all cards collapsed (empty array)", () => {
      createRoot((dispose) => {
        const { isExpanded } = createCollapsibleState()

        expect(isExpanded(0)).toBe(false)
        expect(isExpanded(1)).toBe(false)
        expect(isExpanded(2)).toBe(false)

        dispose()
      })
    })

    it("undefined indices return false (collapsed)", () => {
      createRoot((dispose) => {
        const { isExpanded } = createCollapsibleState()

        // Even indices that don't exist should return false
        expect(isExpanded(99)).toBe(false)
        expect(isExpanded(-1)).toBe(false)

        dispose()
      })
    })
  })

  describe("toggle behavior", () => {
    it("toggles a single card from collapsed to expanded", () => {
      createRoot((dispose) => {
        const { toggleCard, isExpanded } = createCollapsibleState()

        expect(isExpanded(0)).toBe(false)

        toggleCard(0)

        expect(isExpanded(0)).toBe(true)

        dispose()
      })
    })

    it("toggles a single card from expanded to collapsed", () => {
      createRoot((dispose) => {
        const { toggleCard, isExpanded } = createCollapsibleState()

        toggleCard(0) // expand
        expect(isExpanded(0)).toBe(true)

        toggleCard(0) // collapse
        expect(isExpanded(0)).toBe(false)

        dispose()
      })
    })

    it("toggles cards independently", () => {
      createRoot((dispose) => {
        const { toggleCard, isExpanded } = createCollapsibleState()

        // All start collapsed
        expect(isExpanded(0)).toBe(false)
        expect(isExpanded(1)).toBe(false)
        expect(isExpanded(2)).toBe(false)

        // Expand only card 1
        toggleCard(1)
        expect(isExpanded(0)).toBe(false)
        expect(isExpanded(1)).toBe(true)
        expect(isExpanded(2)).toBe(false)

        // Expand card 0, card 1 stays expanded
        toggleCard(0)
        expect(isExpanded(0)).toBe(true)
        expect(isExpanded(1)).toBe(true)
        expect(isExpanded(2)).toBe(false)

        // Collapse card 1, others unaffected
        toggleCard(1)
        expect(isExpanded(0)).toBe(true)
        expect(isExpanded(1)).toBe(false)
        expect(isExpanded(2)).toBe(false)

        dispose()
      })
    })

    it("handles rapid toggles correctly", () => {
      createRoot((dispose) => {
        const { toggleCard, isExpanded } = createCollapsibleState()

        // Rapidly toggle the same card
        toggleCard(0) // true
        toggleCard(0) // false
        toggleCard(0) // true
        toggleCard(0) // false
        toggleCard(0) // true

        expect(isExpanded(0)).toBe(true)

        dispose()
      })
    })
  })

  describe("multiple cards expanded simultaneously", () => {
    it("allows all cards to be expanded at once", () => {
      createRoot((dispose) => {
        const { toggleCard, isExpanded } = createCollapsibleState()

        toggleCard(0)
        toggleCard(1)
        toggleCard(2)

        expect(isExpanded(0)).toBe(true)
        expect(isExpanded(1)).toBe(true)
        expect(isExpanded(2)).toBe(true)

        dispose()
      })
    })

    it("allows all cards to be collapsed at once", () => {
      createRoot((dispose) => {
        const { toggleCard, isExpanded } = createCollapsibleState()

        // Expand all
        toggleCard(0)
        toggleCard(1)
        toggleCard(2)

        // Collapse all
        toggleCard(0)
        toggleCard(1)
        toggleCard(2)

        expect(isExpanded(0)).toBe(false)
        expect(isExpanded(1)).toBe(false)
        expect(isExpanded(2)).toBe(false)

        dispose()
      })
    })
  })

  describe("sparse array behavior", () => {
    it("handles non-sequential indices", () => {
      createRoot((dispose) => {
        const { toggleCard, isExpanded } = createCollapsibleState()

        // Toggle index 5 without touching 0-4
        toggleCard(5)

        expect(isExpanded(0)).toBe(false)
        expect(isExpanded(5)).toBe(true)

        dispose()
      })
    })
  })
})

// ============================================================================
// Document anti-patterns that DON'T work in SolidJS
// ============================================================================

describe("SolidJS Reactivity Anti-Patterns (Documentation)", () => {
  /**
   * These tests document patterns that look correct but have reactivity issues.
   * They're marked as documentation, not as failures.
   */

  it("documents: createSignal with Set has reactivity issues for per-item updates", () => {
    // This pattern LOOKS like it should work but doesn't provide fine-grained reactivity:
    //
    // const [expandedCards, setExpandedCards] = createSignal<Set<string>>(new Set())
    // const toggleCard = (id: string) => {
    //   setExpandedCards(prev => {
    //     const next = new Set(prev)
    //     if (next.has(id)) next.delete(id)
    //     else next.add(id)
    //     return next
    //   })
    // }
    //
    // Problem: When the Set reference changes, ALL subscribers update,
    // even if they're only interested in a single item.
    //
    // Solution: Use createStore<boolean[]> or createStore<Record<number, boolean>>

    expect(true).toBe(true) // Documentation test
  })

  it("documents: helper functions break reactive tracking", () => {
    // This pattern breaks reactive tracking:
    //
    // const isExpanded = (id: string) => expandedCards()[id]
    //
    // // In JSX:
    // <Show when={isExpanded(item.id)}>  // ❌ Not reactive!
    //
    // Problem: The store access happens inside the function, not in a reactive context.
    //
    // Solution: Access store directly in JSX:
    // <Show when={expandedCards[index()]}>  // ✅ Reactive!

    expect(true).toBe(true) // Documentation test
  })
})
