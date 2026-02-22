# Fix Plan: Reactive-Alpha's Findings

**Source Audit**: reactive-alpha-hooks.md
**Planner**: Planner-ReactiveAlpha
**Date**: 2026-01-17

---

## Summary

| Severity | Findings | Files | Est. LOC Changes |
| -------- | -------- | ----- | ---------------- |
| High     | 1        | 1     | ~150             |
| Medium   | 1        | 1     | ~40              |

**Total Files**: 2
**Total Est. LOC**: ~190
**Recommended Workers**: 2 (one per finding, due to independent scope)

---

## Work Packages

### Package 1: OptimisticMemory Store Migration (Critical Priority)

**Assigned To**: Worker-1
**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/hooks/useConversationHistory.tsx` (~150 LOC changes)

**Overview**: The `optimisticMessage` signal holds an `OptimisticMemory` object with a nested `output` array that receives frequent incremental updates during streaming. Currently, every update creates a full copy of the object and array via spread operators. Migrating to `createStore` with `produce()` enables fine-grained reactivity and cleaner mutation syntax.

**Fixes**:

#### 1.1 Replace createSignal with createStore (High)

- **Location**: `useConversationHistory.tsx:92-93`
- **Current Code**:

```typescript
const [optimisticMessage, setOptimisticMessage] =
  createSignal<OptimisticMemory | null>(null)
```

- **Fix**: Replace with `createStore` wrapping the nullable value:

```typescript
import { createStore, produce, reconcile } from "solid-js/store"

// Wrap nullable value in an object for store compatibility
const [optimisticStore, setOptimisticStore] = createStore<{
  current: OptimisticMemory | null
}>({ current: null })

// Create accessor for backward compatibility with consumers
const optimisticMessage = () => optimisticStore.current
```

- **Verification**:
  - Ensure `optimisticMessage()` still returns `OptimisticMemory | null`
  - Components consuming `optimisticMessage` should continue working without changes

#### 1.2 Refactor addOptimisticMessage (High)

- **Location**: `useConversationHistory.tsx:191-208`
- **Current Code**:

```typescript
const addOptimisticMessage = (input: PromptV2Content[]): string => {
  const timestamp = Date.now()
  const tempPairId = `optimistic-${timestamp}`

  const newOptimisticMessage: OptimisticMemory = {
    id: tempPairId,
    input: input,
    output: [],
    timestamp: new Date(timestamp),
    isOptimistic: true,
    score: 0,
    vector_distance: 0,
    depth: 0,
  }

  setOptimisticMessage(newOptimisticMessage)
  return tempPairId
}
```

- **Fix**:

```typescript
const addOptimisticMessage = (input: PromptV2Content[]): string => {
  const timestamp = Date.now()
  const tempPairId = `optimistic-${timestamp}`

  const newOptimisticMessage: OptimisticMemory = {
    id: tempPairId,
    input: input,
    output: [],
    timestamp: new Date(timestamp),
    isOptimistic: true,
    score: 0,
    vector_distance: 0,
    depth: 0,
  }

  setOptimisticStore("current", newOptimisticMessage)
  return tempPairId
}
```

- **Verification**: Test creating a new optimistic message and ensure it appears in the chat feed

#### 1.3 Refactor updateOptimisticResponse - Streaming Text (High)

- **Location**: `useConversationHistory.tsx:212-248`
- **Current Code**: Complex spread-based updates to append/modify text content in output array
- **Fix**: Use `produce()` for in-place mutations:

```typescript
const updateOptimisticResponse = (responseChunk: string) => {
  setOptimisticStore(
    produce((state) => {
      if (!state.current) return

      const output = state.current.output || []

      // If no output yet, create first text content
      if (output.length === 0) {
        output.push({ type: "text" as const, content: responseChunk })
        return
      }

      const lastItem = output[output.length - 1]

      // If last item is text, append to it
      if (lastItem?.type === "text") {
        lastItem.content += responseChunk
        return
      }

      // If last item is not text (e.g., tool call), append new text content
      output.push({ type: "text" as const, content: responseChunk })
    })
  )
}
```

- **Verification**: Test streaming response - text should append correctly without duplications

#### 1.4 Refactor finalizeOptimisticMessage (High)

- **Location**: `useConversationHistory.tsx:252-326`
- **Current Code**: Uses functional update pattern with spread operators
- **Fix**:

```typescript
const finalizeOptimisticMessage = (finalizedPairId: string) => {
  const prev = optimisticStore.current

  if (!prev) {
    console.warn(
      "[finalizeOptimisticMessage] No optimistic message to finalize, scheduling refetch in 1s",
      { finalizedPairId, userId: user()?.uid }
    )
    refetchTimer = setTimeout(() => {
      query.refetch()
      refetchTimer = undefined
    }, 1000)
    return
  }

  // Convert optimistic message to final Memory format
  const finalizedMessage: Memory = {
    id: finalizedPairId,
    input: prev.input,
    output: prev.output,
    timestamp: prev.timestamp,
    score: prev.score,
    vector_distance: prev.vector_distance,
    depth: prev.depth,
  }

  // Update the cached data directly without refetching
  queryClient.setQueryData(
    conversationKeys.list(user()?.uid ?? ""),
    (oldData: InfiniteData<ConversationResponse> | undefined) => {
      if (!oldData) return oldData

      // Add the finalized message to the first page (most recent)
      if (oldData.pages.length === 0) {
        return {
          ...oldData,
          pages: [{ items: [finalizedMessage], nextCursor: "" }],
        }
      }

      // Check if the finalized message already exists in the first page
      const messageExists = oldData.pages[0].items.some(
        (item) => item.id === finalizedPairId
      )
      if (messageExists) {
        return oldData
      }

      const newPages = [
        {
          ...oldData.pages[0],
          items: [finalizedMessage, ...oldData.pages[0].items],
        },
        ...oldData.pages.slice(1),
      ]

      return { ...oldData, pages: newPages }
    }
  )

  // Clear the optimistic message
  setOptimisticStore("current", null)
}
```

- **Verification**: Test that finalized messages appear in the conversation history and optimistic message clears

#### 1.5 Refactor setImagePartial (High)

- **Location**: `useConversationHistory.tsx:329-370`
- **Current Code**: Spread-based array iteration and update
- **Fix**:

```typescript
const setImagePartial = (_index: number, b64: string) => {
  if (!b64) return
  const dataUrl = `data:image/png;base64,${b64}`

  setOptimisticStore(
    produce((state) => {
      if (!state.current) return

      const output = state.current.output || []

      // Find and update the most recent tool_result_image block
      for (let i = output.length - 1; i >= 0; i--) {
        if (output[i].type === "tool_result_image") {
          output[i].content = dataUrl
          state.current.generatedImagePartial = undefined
          return
        }
      }

      // If no tool_result_image block exists yet, create one
      const toolResultImageContent: ContentV2 = {
        type: "tool_result_image",
        content: dataUrl,
        toolCallResponse: {
          id: "",
          output: JSON.stringify({ title: "Image" }),
        },
      }

      output.push(toolResultImageContent)
      state.current.generatedImagePartial = undefined
    })
  )
}
```

- **Verification**: Test progressive image generation updates

#### 1.6 Refactor setImageCompleted (High)

- **Location**: `useConversationHistory.tsx:372-425`
- **Current Code**: Spread-based find and update
- **Fix**:

```typescript
const setImageCompleted = (toolCallId: string, url: string, title: string) => {
  if (!url || !toolCallId) return

  setOptimisticStore(
    produce((state) => {
      if (!state.current) return

      const output = state.current.output || []

      // Find and update the tool_result_image block with final image
      for (let i = output.length - 1; i >= 0; i--) {
        if (
          output[i].type === "tool_result_image" &&
          output[i].toolCallResponse?.id === toolCallId
        ) {
          const metadata = { title }
          output[i].content = url
          output[i].toolCallResponse = {
            id: toolCallId,
            output: JSON.stringify(metadata),
          }
          state.current.generatedImagePartial = undefined
          return
        }
      }

      // If not found, create new tool_result_image block
      const metadata = { title }
      const toolResultImageContent: ContentV2 = {
        type: "tool_result_image",
        content: url,
        toolCallResponse: {
          id: toolCallId,
          output: JSON.stringify(metadata),
        },
      }
      output.push(toolResultImageContent)
      state.current.generatedImagePartial = undefined
    })
  )
}
```

- **Verification**: Test completed image display after generation

#### 1.7 Refactor addToolCalls (High)

- **Location**: `useConversationHistory.tsx:427-471`
- **Current Code**: Nested loops with spread-based updates
- **Fix**:

```typescript
const addToolCalls = (toolCalls: ToolCallInfo[]) => {
  if (!toolCalls || toolCalls.length === 0) return

  setOptimisticStore(
    produce((state) => {
      if (!state.current) return

      const output = state.current.output || []

      for (const toolCall of toolCalls) {
        const existingIndex = output.findIndex(
          (item) =>
            item.type === "tool_call" && item.toolCall?.id === toolCall.id
        )

        if (existingIndex >= 0 && output[existingIndex].toolCall) {
          // Update existing streaming tool call with final parsed args
          output[existingIndex].toolCall!.args = toolCall.args
        } else {
          // Create new tool call block if it doesn't exist
          const toolCallContent: ContentV2 = {
            type: "tool_call",
            content: "",
            toolCall: {
              id: toolCall.id,
              name: toolCall.name,
              args: toolCall.args,
            },
          }
          output.push(toolCallContent)
        }
      }
    })
  )
}
```

- **Verification**: Test tool call display during streaming

#### 1.8 Refactor addToolCallProgress (High)

- **Location**: `useConversationHistory.tsx:473-539`
- **Current Code**: Complex conditional logic with spread updates
- **Fix**:

```typescript
const addToolCallProgress = (toolCallData: ToolCallProgressData) => {
  if (!toolCallData) return

  setOptimisticStore(
    produce((state) => {
      if (!state.current) return

      const output = state.current.output || []

      if (toolCallData.id) {
        // First event with ID - check if already exists (Strict Mode)
        const exists = output.some(
          (c) => c.type === "tool_call" && c.toolCall?.id === toolCallData.id
        )
        if (exists) return

        // Create new tool call block
        const toolCallContentEntry: ContentV2 = {
          type: "tool_call",
          content: "",
          toolCall: {
            id: toolCallData.id,
            name: toolCallData.name || "",
            args: {},
            rawArguments: toolCallData.arguments || "",
          },
        }
        output.push(toolCallContentEntry)
      } else {
        // No ID - append arguments to the most recent tool call
        const lastIndex = output.length - 1
        if (lastIndex >= 0 && output[lastIndex]?.type === "tool_call") {
          const currentArgs = output[lastIndex].toolCall?.rawArguments || ""
          const newArgs = toolCallData.arguments || ""

          // Strict Mode protection
          if (currentArgs.endsWith(newArgs)) return

          if (output[lastIndex].toolCall) {
            output[lastIndex].toolCall!.rawArguments = currentArgs + newArgs
          }
        }
      }
    })
  )
}
```

- **Verification**: Test progressive tool call argument streaming

#### 1.9 Refactor addToolCallCompleted (High)

- **Location**: `useConversationHistory.tsx:541-605`
- **Current Code**: Find, update, and conditional push with spreads
- **Fix**:

```typescript
const addToolCallCompleted = (id: string, name: string) => {
  if (!id) return

  setOptimisticStore(
    produce((state) => {
      if (!state.current) return

      const output = state.current.output || []

      // Find the tool call with matching ID
      let toolCallIndex = -1
      let toolCallArgs: Record<string, unknown> = {}

      for (let i = 0; i < output.length; i++) {
        if (output[i].type === "tool_call" && output[i].toolCall?.id === id) {
          toolCallIndex = i
          const toolCall = output[i].toolCall
          if (toolCall?.rawArguments) {
            try {
              toolCallArgs = JSON.parse(toolCall.rawArguments) as Record<
                string,
                unknown
              >
              toolCall.args = toolCallArgs
            } catch {
              // Keep rawArguments if parsing fails
            }
          } else if (toolCall?.args) {
            toolCallArgs = toolCall.args
          }
          break
        }
      }

      // For create_image tool, create tool_result_image block immediately
      if (name === "create_image" && toolCallIndex >= 0) {
        const title = (toolCallArgs.title ||
          toolCallArgs.prompt ||
          "Image") as string
        const metadata = { title }
        const toolResultImageContent: ContentV2 = {
          type: "tool_result_image",
          content: "",
          toolCallResponse: {
            id: id,
            output: JSON.stringify(metadata),
          },
        }
        output.push(toolResultImageContent)

        // Auto-collapse the tool call
        const toolCall = output[toolCallIndex]?.toolCall
        if (toolCall) {
          toolCall.rawArguments = undefined
        }
      }
    })
  )
}
```

- **Verification**: Test image generation tool call completion

#### 1.10 Refactor addReasoningContent (High)

- **Location**: `useConversationHistory.tsx:607-644`
- **Current Code**: Check last item type, spread to update or push
- **Fix**:

```typescript
const addReasoningContent = (reasoningContent: string) => {
  if (!reasoningContent) return

  setOptimisticStore(
    produce((state) => {
      if (!state.current) return

      const output = state.current.output || []
      const lastIndex = output.length - 1

      if (lastIndex >= 0 && output[lastIndex]?.type === "reasoning") {
        // Append to existing reasoning block
        output[lastIndex].content += reasoningContent
        output[lastIndex].isStreaming = true
      } else {
        // Create new reasoning block
        const reasoningContentEntry: ContentV2 = {
          type: "reasoning",
          content: reasoningContent,
          isStreaming: true,
        }
        output.push(reasoningContentEntry)
      }
    })
  )
}
```

- **Verification**: Test reasoning content streaming display

#### 1.11 Refactor setReasoningComplete (High)

- **Location**: `useConversationHistory.tsx:646-666`
- **Current Code**: Find and update with spread
- **Fix**:

```typescript
const setReasoningComplete = () => {
  setOptimisticStore(
    produce((state) => {
      if (!state.current) return

      const output = state.current.output || []

      // Find the last reasoning block and mark it as complete
      for (let i = output.length - 1; i >= 0; i--) {
        if (output[i].type === "reasoning") {
          output[i].isStreaming = false
          break
        }
      }
    })
  )
}
```

- **Verification**: Test reasoning block completes and stops showing streaming indicator

#### 1.12 Refactor addSeedMemories (High)

- **Location**: `useConversationHistory.tsx:668-696`
- **Current Code**: Spread to prepend to output array
- **Fix**:

```typescript
const addSeedMemories = (seedMemories: {
  memories: Array<{
    pairID: string
    parent?: string
    preview?: string
    timestamp?: string
  }>
}) => {
  if (!seedMemories?.memories || seedMemories.memories.length === 0) return

  setOptimisticStore(
    produce((state) => {
      if (!state.current) return

      const seedMemoriesContent: ContentV2 = {
        type: "seed_memories",
        content: JSON.stringify(seedMemories),
      }

      // Insert at beginning of output array
      state.current.output.unshift(seedMemoriesContent)
    })
  )
}
```

- **Verification**: Test seed memories appear at the start of response content

#### 1.13 Refactor addToolResult (High)

- **Location**: `useConversationHistory.tsx:698-747`
- **Current Code**: Check, push, find, and modify with spreads
- **Fix**:

```typescript
const addToolResult = (toolResult: { id: string; output: string }) => {
  if (!toolResult || !toolResult.id) return

  setOptimisticStore(
    produce((state) => {
      if (!state.current) return

      const output = state.current.output || []

      // Check if this is a tool_result_image (already created)
      const isImageResult = output.some(
        (part) =>
          part.type === "tool_result_image" &&
          part.toolCallResponse?.id === toolResult.id
      )

      if (!isImageResult) {
        // Create regular tool_result block
        const toolResultContent: ContentV2 = {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: toolResult.id,
            output: toolResult.output,
          },
        }
        output.push(toolResultContent)
      }

      // Auto-collapse the corresponding tool call
      for (let i = 0; i < output.length; i++) {
        const outputItem = output[i]
        if (
          outputItem?.type === "tool_call" &&
          outputItem.toolCall?.id === toolResult.id
        ) {
          if (outputItem.toolCall) {
            outputItem.toolCall.rawArguments = undefined
          }
          break
        }
      }
    })
  )
}
```

- **Verification**: Test tool results display and tool call auto-collapse

---

### Package 2: Modal Registry Store Migration (Medium Priority)

**Assigned To**: Worker-2
**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/hooks/useModal.tsx` (~40 LOC changes)

**Overview**: The `modals` signal holds a dictionary of modal states where individual entries are added, removed, or updated. Migrating to `createStore` enables per-modal fine-grained updates.

**Fixes**:

#### 2.1 Replace createSignal with createStore (Medium)

- **Location**: `useModal.tsx:51-53`
- **Current Code**:

```typescript
const [modals, setModals] = createSignal<{
  [key in ModalId]?: SingleModalState
}>({})
```

- **Fix**:

```typescript
import { createStore, reconcile } from "solid-js/store"

const [modals, setModals] = createStore<{
  [key in ModalId]?: SingleModalState
}>({})
```

- **Verification**: Ensure modals render correctly after migration

#### 2.2 Refactor Modal Open Handler (Medium)

- **Location**: `useModal.tsx:84-91`
- **Current Code**:

```typescript
setModals((prev) => ({
  ...prev,
  [id]: {
    component: registration.component,
    zIndex: getMaxZIndex() + 1,
    initialTabId: tabId,
  },
}))
```

- **Fix**:

```typescript
setModals(id, {
  component: registration.component,
  zIndex: getMaxZIndex() + 1,
  initialTabId: tabId,
})
```

- **Verification**: Test opening multiple modals

#### 2.3 Refactor Modal Close Handler (Medium)

- **Location**: `useModal.tsx:95-98`
- **Current Code**:

```typescript
setModals((prev) => {
  const { [id]: _, ...rest } = prev
  return rest
})
```

- **Fix**:

```typescript
setModals(id, undefined)
```

- **Verification**: Test closing modals - ensure they are removed from the DOM

#### 2.4 Refactor Bring to Front Handler (Medium)

- **Location**: `useModal.tsx:101-123`
- **Current Code**:

```typescript
setModals((prev) => {
  const currentModal = prev[id]
  if (!currentModal) return prev

  const otherModals = Object.entries(prev)
    .filter(([key]) => key !== id)
    .map(([, modal]) => modal)

  const maxZIndex = otherModals.reduce(
    (max, modal) => Math.max(max, modal?.zIndex || 0),
    0
  )

  if ((currentModal.zIndex || 0) >= maxZIndex) return prev

  return {
    ...prev,
    [id]: {
      ...currentModal,
      zIndex: maxZIndex + 1,
    },
  }
})
```

- **Fix**:

```typescript
const currentModal = modals[id]
if (!currentModal) return

const otherModals = Object.entries(modals)
  .filter(([key]) => key !== id)
  .map(([, modal]) => modal)

const maxZIndex = otherModals.reduce(
  (max, modal) => Math.max(max, modal?.zIndex || 0),
  0
)

if ((currentModal.zIndex || 0) >= maxZIndex) return

setModals(id, "zIndex", maxZIndex + 1)
```

- **Verification**: Test clicking on background modal brings it to front

#### 2.5 Refactor closeAllModals (Medium)

- **Location**: `useModal.tsx:147-149`
- **Current Code**:

```typescript
const closeAllModals = () => {
  setModals({})
}
```

- **Fix**:

```typescript
const closeAllModals = () => {
  setModals(reconcile({}))
}
```

- **Verification**: Test close all modals functionality

#### 2.6 Update getModalState (Medium)

- **Location**: `useModal.tsx:151`
- **Current Code**:

```typescript
const getModalState = (id: ModalId) => modals()[id]
```

- **Fix**: With createStore, `modals` is now a direct object, not a function:

```typescript
const getModalState = (id: ModalId) => modals[id]
```

- **Verification**: Test that modal state is correctly retrieved

#### 2.7 Update getMaxZIndex Helper (Medium)

- **Location**: `useModal.tsx:66-71`
- **Current Code**:

```typescript
const getMaxZIndex = () => {
  const currentModals = modals()
  return Object.values(currentModals)
    .map((modal) => modal?.zIndex || 0)
    .reduce((max, current) => Math.max(max, current), 0)
}
```

- **Fix**: With createStore, access the store directly:

```typescript
const getMaxZIndex = () => {
  return Object.values(modals)
    .map((modal) => modal?.zIndex || 0)
    .reduce((max, current) => Math.max(max, current), 0)
}
```

- **Verification**: Test z-index calculation when opening multiple modals

#### 2.8 Update For Each in JSX (Medium)

- **Location**: `useModal.tsx:204`
- **Current Code**:

```typescript
<For each={Object.entries(modals())}>
```

- **Fix**: With createStore, `modals` is now a direct object:

```typescript
<For each={Object.entries(modals)}>
```

- **Verification**: Test that all open modals render correctly

---

## Fix Dependencies

1. **Package 1** (useConversationHistory.tsx) - No dependencies, can start immediately
2. **Package 2** (useModal.tsx) - No dependencies, can start immediately

The two packages are **independent** and can be worked on in parallel by different workers.

---

## Import Changes Summary

### useConversationHistory.tsx

Add to imports:

```typescript
import { createStore, produce } from "solid-js/store"
```

### useModal.tsx

Add to imports:

```typescript
import { createStore, reconcile } from "solid-js/store"
```

Remove `createSignal` from existing solid-js import if no longer used.

---

## Verification Checklist

### Package 1 (useConversationHistory.tsx)

- [ ] `optimisticMessage()` returns correct type (`OptimisticMemory | null`)
- [ ] New optimistic messages appear in chat feed
- [ ] Streaming text appends correctly without duplication
- [ ] Finalized messages move to conversation history
- [ ] Progressive image generation updates work
- [ ] Completed images display with correct metadata
- [ ] Tool calls display during streaming
- [ ] Tool call arguments stream progressively
- [ ] Tool call completion creates result blocks
- [ ] Reasoning content streams and completes
- [ ] Seed memories appear at start of response
- [ ] Tool results display and tool calls auto-collapse

### Package 2 (useModal.tsx)

- [ ] Modals open correctly with proper z-index
- [ ] Modals close correctly (removed from DOM)
- [ ] Clicking background modal brings it to front
- [ ] Close all modals works
- [ ] Modal state is retrievable via getModalState

### Final Verification

- [ ] All high fixes implemented
- [ ] All medium fixes implemented
- [ ] Lint passes: `bun lint`
- [ ] Build succeeds: `bun run build`
- [ ] Manual testing: Send a message and verify streaming works correctly
- [ ] Manual testing: Open/close multiple modals and verify behavior

---

## Risk Assessment

| Fix                           | Risk Level  | Notes                                                   |
| ----------------------------- | ----------- | ------------------------------------------------------- |
| Package 1 (optimisticMessage) | Medium-High | Core streaming functionality; thorough testing required |
| Package 2 (modals)            | Low-Medium  | Less critical; modal system is simpler                  |

**Rollback Strategy**: Both changes are isolated to single files. If issues arise, revert the specific file to the previous commit.

---

_Plan created by Planner-ReactiveAlpha_

---

## Review Results

**Reviewer**: Reviewer-ReactiveAlpha
**Date**: 2026-01-17
**Overall Status**: ✅ All Fixed

### Finding Status

| Finding                                   | Severity  | Status   | Notes                                                                                          |
| ----------------------------------------- | --------- | -------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 1.1 Replace createSignal with createStore | 🔴 High   | ✅ Fixed | `createStore` used with `{ current: OptimisticMemory                                           | null }`wrapper; accessor properly returns`optimisticStore.current` |
| 1.2 Refactor addOptimisticMessage         | 🔴 High   | ✅ Fixed | Uses `setOptimisticStore("current", newOptimisticMessage)`                                     |
| 1.3 Refactor updateOptimisticResponse     | 🔴 High   | ✅ Fixed | Uses `produce()` for in-place mutations                                                        |
| 1.4 Refactor finalizeOptimisticMessage    | 🔴 High   | ✅ Fixed | Accesses `optimisticStore.current` directly; clears with `setOptimisticStore("current", null)` |
| 1.5 Refactor setImagePartial              | 🔴 High   | ✅ Fixed | Uses `produce()` for in-place mutations                                                        |
| 1.6 Refactor setImageCompleted            | 🔴 High   | ✅ Fixed | Uses `produce()` for in-place mutations                                                        |
| 1.7 Refactor addToolCalls                 | 🔴 High   | ✅ Fixed | Uses `produce()` for in-place mutations                                                        |
| 1.8 Refactor addToolCallProgress          | 🔴 High   | ✅ Fixed | Uses `produce()` for in-place mutations                                                        |
| 1.9 Refactor addToolCallCompleted         | 🔴 High   | ✅ Fixed | Uses `produce()` for in-place mutations                                                        |
| 1.10 Refactor addReasoningContent         | 🔴 High   | ✅ Fixed | Uses `produce()` for in-place mutations                                                        |
| 1.11 Refactor setReasoningComplete        | 🔴 High   | ✅ Fixed | Uses `produce()` for in-place mutations                                                        |
| 1.12 Refactor addSeedMemories             | 🔴 High   | ✅ Fixed | Uses `produce()` for in-place mutations                                                        |
| 1.13 Refactor addToolResult               | 🔴 High   | ✅ Fixed | Uses `produce()` for in-place mutations                                                        |
| 2.1 Replace createSignal with createStore | 🟡 Medium | ✅ Fixed | `createStore` with proper type annotation                                                      |
| 2.2 Refactor Modal Open Handler           | 🟡 Medium | ✅ Fixed | Uses path-based `setModals(id, {...})`                                                         |
| 2.3 Refactor Modal Close Handler          | 🟡 Medium | ✅ Fixed | Uses `setModals(id, undefined)`                                                                |
| 2.4 Refactor Bring to Front Handler       | 🟡 Medium | ✅ Fixed | Accesses `modals[id]` directly; uses path-based `setModals(id, "zIndex", ...)`                 |
| 2.5 Refactor closeAllModals               | 🟡 Medium | ✅ Fixed | Uses `setModals(reconcile({}))`                                                                |
| 2.6 Update getModalState                  | 🟡 Medium | ✅ Fixed | Accesses `modals[id]` directly (not as function)                                               |
| 2.7 Update getMaxZIndex Helper            | 🟡 Medium | ✅ Fixed | Accesses `Object.values(modals)` directly                                                      |
| 2.8 Update For Each in JSX                | 🟡 Medium | ✅ Fixed | Uses `Object.entries(modals)` directly                                                         |

### Verification Summary

**useConversationHistory.tsx**:

- ✅ Signal replaced with `createStore` (lines 94-96)
- ✅ All 13 setter calls refactored to use `produce()` or path-based updates
- ✅ `optimisticMessage()` returns correct type `OptimisticMemory | null` (line 99)
- ✅ Import includes `createStore, produce` from "solid-js/store" (line 17)

**useModal.tsx**:

- ✅ Signal replaced with `createStore` (lines 45-47)
- ✅ All setters using path-based updates (`setModals(id, ...)`, `setModals(id, "zIndex", ...)`)
- ✅ `modals` accessed directly as store object, not as function
- ✅ Import includes `createStore, reconcile` from "solid-js/store" (line 3)

### Remaining Issues

None. All findings from the original audit have been fully addressed.

---

_Reviewed by Reviewer-ReactiveAlpha_
