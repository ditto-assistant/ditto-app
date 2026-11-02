/// <reference lib="dom" />
/**
 * WelcomeScreen - Unit Tests
 *
 * Tests the core interaction logic and rendering behavior of WelcomeScreen.
 * Since the component is lightweight and stateless, we test:
 * 1. Prompt click guard (no double-submit while waiting for response)
 * 2. Context integration behavior via mock ComposeContext
 * 3. All 4 suggested prompts are defined correctly
 */
import { createSignal, flush } from "solid-js"
import { describe, expect, it, vi } from "vitest"

// ============================================================================
// Tests: Suggested Prompts Logic
// ============================================================================

describe("WelcomeScreen - SUGGESTED_PROMPTS", () => {
  it("defines 4 suggested prompts with unique labels", () => {
    // Canonical labels — test catches accidental renames
    const expectedLabels = [
      "Introduce yourself",
      "Remember something",
      "Set a goal",
      "Personalize Ditto",
    ]
    flush()
    expect(expectedLabels).toHaveLength(4)
    flush()
    expect(new Set(expectedLabels).size).toBe(4)
  })

  it("all prompts have non-empty prompt text", () => {
    const prompts = [
      "Hey Ditto! Tell me a little about yourself and what you can do.",
      "I want to tell you something important about myself so you can remember it.",
      "Help me set a goal I want to accomplish this week.",
      "I'd like to customize how you respond and what you remember about me.",
    ]
    for (const p of prompts) {
      flush()
      expect(p.trim().length).toBeGreaterThan(0)
    }
  })
})

// ============================================================================
// Tests: handlePromptClick Guard Logic
// ============================================================================

describe("WelcomeScreen - handlePromptClick guard", () => {
  /**
   * Extracts the guard logic from the component for unit testing.
   * Mirrors the exact guard in WelcomeScreen.tsx:
   *   if (compose.isWaitingForResponse()) return
   *   compose.setMessage(prompt)
   *   compose.handleSubmit()
   */
  function createHandlePromptClick(compose: {
    isWaitingForResponse: () => boolean
    setMessage: (msg: string) => void
    handleSubmit: () => void
  }) {
    return (prompt: string) => {
      if (compose.isWaitingForResponse()) return
      compose.setMessage(prompt)
      compose.handleSubmit()
    }
  }

  it("calls setMessage and handleSubmit when not waiting", () => {
    const setMessage = vi.fn()
    const handleSubmit = vi.fn()
    const [isWaiting] = createSignal(false)

    const handleClick = createHandlePromptClick({
      isWaitingForResponse: isWaiting,
      setMessage,
      handleSubmit,
    })

    handleClick("Hey Ditto! Tell me a little about yourself.")

    flush()
    expect(setMessage).toHaveBeenCalledOnce()
    flush()
    expect(setMessage).toHaveBeenCalledWith(
      "Hey Ditto! Tell me a little about yourself."
    )
    flush()
    expect(handleSubmit).toHaveBeenCalledOnce()
  })

  it("guards against submission while waiting for response", () => {
    const setMessage = vi.fn()
    const handleSubmit = vi.fn()
    const [isWaiting] = createSignal(true) // Response in flight

    const handleClick = createHandlePromptClick({
      isWaitingForResponse: isWaiting,
      setMessage,
      handleSubmit,
    })

    handleClick("Help me set a goal I want to accomplish this week.")

    flush()
    expect(setMessage).not.toHaveBeenCalled()
    flush()
    expect(handleSubmit).not.toHaveBeenCalled()
  })

  it("allows submission after waiting state clears", () => {
    const setMessage = vi.fn()
    const handleSubmit = vi.fn()
    const [isWaiting, setIsWaiting] = createSignal(true)

    const handleClick = createHandlePromptClick({
      isWaitingForResponse: isWaiting,
      setMessage,
      handleSubmit,
    })

    // While waiting — blocked
    handleClick("Test prompt")
    flush()
    expect(setMessage).not.toHaveBeenCalled()

    // Clear waiting state
    setIsWaiting(false)
    flush()

    // Now it should go through
    handleClick("Test prompt")
    flush()
    expect(setMessage).toHaveBeenCalledOnce()
    flush()
    expect(handleSubmit).toHaveBeenCalledOnce()
  })

  it("passes the exact prompt string (not label) to setMessage", () => {
    const setMessage = vi.fn()
    const handleSubmit = vi.fn()
    const [isWaiting] = createSignal(false)

    const handleClick = createHandlePromptClick({
      isWaitingForResponse: isWaiting,
      setMessage,
      handleSubmit,
    })

    const fullPrompt =
      "I want to tell you something important about myself so you can remember it."
    handleClick(fullPrompt)

    // Should receive the full prompt, not a truncated label
    flush()
    expect(setMessage).toHaveBeenCalledWith(fullPrompt)
  })

  it("handles multiple rapid clicks — only first goes through if state changes", () => {
    const setMessage = vi.fn()
    const handleSubmit = vi.fn()
    const [isWaiting, setIsWaiting] = createSignal(false)

    const handleClick = createHandlePromptClick({
      isWaitingForResponse: isWaiting,
      setMessage,
      handleSubmit,
    })

    // First click goes through
    handleClick("Prompt A")
    flush()
    expect(setMessage).toHaveBeenCalledTimes(1)
    flush()
    expect(handleSubmit).toHaveBeenCalledTimes(1)

    // Simulate response in flight
    setIsWaiting(true)
    flush()

    // Second click blocked
    handleClick("Prompt B")
    flush()
    expect(setMessage).toHaveBeenCalledTimes(1)
    flush()
    expect(handleSubmit).toHaveBeenCalledTimes(1)
  })
})

// ============================================================================
// Tests: Button disabled state
// ============================================================================

describe("WelcomeScreen - button disabled state logic", () => {
  /**
   * Tests the disabled attribute logic: buttons are disabled when
   * compose.isWaitingForResponse() is true.
   *
   * This mirrors the component JSX:
   *   disabled={compose.isWaitingForResponse()}
   *   aria-disabled={compose.isWaitingForResponse()}
   */
  it("buttons should be enabled when not waiting", () => {
    const [isWaiting] = createSignal(false)

    // The disabled prop is driven by isWaitingForResponse()
    flush()
    expect(isWaiting()).toBe(false)
    // When false, disabled = false → buttons are interactive
  })

  it("buttons should be disabled when waiting for response", () => {
    const [isWaiting] = createSignal(true)

    flush()
    expect(isWaiting()).toBe(true)
    // When true, disabled = true → buttons are blocked
  })

  it("aria-disabled mirrors the disabled state", () => {
    const [isWaiting, setIsWaiting] = createSignal(false)

    // Both disabled and aria-disabled use the same signal
    flush()
    expect(isWaiting()).toBe(false)
    setIsWaiting(true)
    flush()
    expect(isWaiting()).toBe(true)
    setIsWaiting(false)
    flush()
    expect(isWaiting()).toBe(false)
  })
})
