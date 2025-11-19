# Fix Stuck Stop Button and Input Clearing Issues

**Author**: Peyton-Spencer\
**Date**: November 19, 2025\
**Topics Covered**: Frontend State Management, React Hooks, Chat UI, Bug Fixes, Error Handling

---

## Table of Contents

- [Overview](#overview)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Appendix: The Derived State Pattern](#appendix-the-derived-state-pattern)
- [Next Steps](#next-steps)

---

## Executive Summary

This report details the resolution of two critical UI bugs in the Ditto App chat interface: the "Stop" button/typing indicator remaining active after message generation completed, and the user input field failing to clear (re-populating with the sent text) after submission. Additionally, error handling was significantly improved to provide specific, actionable feedback to users.

[back to top](#table-of-contents)

---

## Key Accomplishments

- **Fixed Stuck UI State**: The "Stop" button and typing indicator now correctly revert to the "Send" button state immediately upon stream completion.
- **Resolved Input Clearing Issue**: The text input field now clears properly after sending a message and does not mistakenly restore the previous draft.
- **Improved Error Handling**: Replaced generic error messages with specific feedback mapping to backend status codes (e.g., Payment Required, Already Streaming).
- **Performance Optimization**: Eliminated unnecessary polling for stream status when the promise resolves successfully.
- **Code Quality**: Resolved a React warning regarding synchronous state updates within `useEffect` by implementing a Derived State pattern.

[back to top](#table-of-contents)

---

## Technical Changes

### State Synchronization Fix

In `SendMessage.tsx`, the logic relying on polling `getStreamStatus` was replaced with promise-based state updates.

- **Change**: Explicitly called `setIsWaitingForResponse(false)` immediately after the `prompt()` promise resolves.
- **Change**: Removed the `refetch()` call to `useConversationHistory`, relying on optimistic updates and streaming callbacks.
- **Change**: Enhanced error handling to catch and display specific HTTP error codes returned by the backend (402, 429, 208, 413).

### Draft Initialization Logic

In `ComposeContext.tsx`, the logic to restore saved drafts was refactored to prevent re-initialization after clearing.

- **Change**: Introduced an `isInitialized` state flag.
- **Change**: Implemented the **Derived State** pattern to check initialization status during the render phase, ensuring the input is populated before paint without triggering cascading re-renders.

[back to top](#table-of-contents)

---

## Code References

- Frontend: [`ditto-app/src/components/SendMessage.tsx`](../../src/components/SendMessage.tsx) - Updated submission handler and error mapping.
- Frontend: [`ditto-app/src/contexts/ComposeContext.tsx`](../../src/contexts/ComposeContext.tsx) - Refactored draft initialization logic.
- Backend: [`backend/types/errs/errs.go`](../../backend/types/errs/errs.go) - Reference for error status codes.

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Stale Draft Restoration

**Problem**: Clearing the input (`setMessage("")`) caused the effect listening to `promptData` to re-populate the field with old text because the draft data hadn't updated yet.
**Solution**: Implemented a one-time initialization check (`isInitialized`). Once the draft is loaded once, it is never loaded again for that session.

### Challenge 2: Synchronous State Update Warning

**Problem**: Updating `isInitialized` inside a `useEffect` caused React to warn about cascading renders.
**Solution**: Adopted the Derived State pattern (see Appendix) to handle initialization during the render phase.

[back to top](#table-of-contents)

---

## Decisions Made

- **Specific Error Mapping**: Decided to map specific HTTP status codes (402, 429, 208) to user-friendly messages in the frontend rather than relying on the raw error string, improving the user experience.
- **Derived State over useEffect**: Chose to handle initialization in the render pass to ensure the input is populated before the browser paints, preventing visual flicker.

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **UI Interaction**: Verified "Send" clears input and keeps it cleared.
- **Stream Completion**: Verified "Stop" button reverts immediately upon completion.
- **Error Scenarios**: Manually verified that network errors and specific status codes (simulated) display the correct toast message.
- **React Warning**: Confirmed console is clear of "setState within effect" warnings.

[back to top](#table-of-contents)

---

## Appendix: The Derived State Pattern

The **Derived State** pattern is used when you need to update some internal state based on a change in props (or other state) **before** the browser paints the screen. Using `useEffect` for this causes a "flash" of old content because the browser paints _before_ the effect runs and triggers a re-render.

### Example

**Anti-Pattern (Using useEffect):**
This causes two renders: 1. Render with initial state -> 2. Browser Paint -> 3. Effect runs -> 4. Render with new state -> 5. Browser Paint (Flash!)

```tsx
function MyComponent({ initialData }) {
  const [data, setData] = useState(null)

  // ❌ Bad: Triggers a second render after paint
  useEffect(() => {
    if (!data && initialData) {
      setData(initialData)
    }
  }, [initialData])

  return <div>{data}</div>
}
```

**Better Pattern (Derived State):**
This causes an immediate re-render _during_ the render phase. React aborts the first render and immediately retries with the updated state. The browser _only paints once_ with the correct data.

```tsx
function MyComponent({ initialData }) {
  const [data, setData] = useState(null)
  const [isInitialized, setIsInitialized] = useState(false)

  // ✅ Good: Updates state during render
  if (!isInitialized && initialData) {
    setData(initialData)
    setIsInitialized(true)
  }

  return <div>{data}</div>
}
```

**Key Rules:**

1.  Only update state like this inside a conditional (e.g., `if (!isInitialized)`).
2.  This pattern effectively "pauses" the current render and restarts it with new state.
3.  Use this sparingly; usually, computing values directly (e.g., `const filtered = list.filter(...)`) is better than storing them in state. Use Derived State only when you need to _initialize_ state that the user will later modify.

[back to top](#table-of-contents)

---

## Next Steps

- Monitor edge cases where drafts might fail to load if `promptData` is delayed.
- Consider centralized error handling if these status codes are used across other components.

[back to top](#table-of-contents)
