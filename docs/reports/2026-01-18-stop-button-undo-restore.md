# Stop Button: Undo & Restore Implementation

**Author**: Peyton-Spencer\
**Date**: 2026-01-18\
**Topics Covered**: Frontend State Management, Stream Cancellation, User Input Restoration

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Next Steps](#next-steps)

---

## Executive Summary

Implemented a "Stop" button enhancement that cancels streaming responses, removes the optimistic assistant message from the chat, and restores the user's original input (text, images, PDFs, audio) to the composer. This allows users to re-edit or re-send their message after stopping a generation, rather than losing their input entirely.

[back to top](#table-of-contents)

---

## Key Accomplishments

- Added `RollbackData` interface for storing user input state
- Extended optimistic message store to hold rollback data alongside the optimistic message
- Implemented `rollbackOptimisticMessage()` function to clear optimistic UI and return stored input
- Updated `handleStopGeneration` to restore user input when stopping a stream
- Ensured rollback data is cleared on successful stream completion (no stale data)
- All changes pass linting and TypeScript checks

[back to top](#table-of-contents)

---

## Technical Changes

### State Management (useConversationHistory.tsx)

1. **New Interface**: Added `RollbackData` to define the structure for storing restorable user input:

   ```typescript
   export interface RollbackData {
     messageText: string
     images: Array<string | File>
     documents: File[]
     audios: File[]
   }
   ```

2. **Extended Store**: The optimistic store now tracks both the current optimistic message AND rollback data:

   ```typescript
   const [optimisticStore, setOptimisticStore] = createStore<{
     current: OptimisticMemory | null
     rollbackData: RollbackData | null
   }>({ current: null, rollbackData: null })
   ```

3. **Updated `addOptimisticMessage`**: Now accepts optional `rollbackData` parameter and stores it atomically with the optimistic message.

4. **New `rollbackOptimisticMessage` function**: Clears the optimistic message and returns the stored rollback data for restoration.

5. **Updated `finalizeOptimisticMessage`**: Clears both `current` and `rollbackData` when stream completes successfully.

### User Interface (SendMessage.tsx)

1. **Capture Rollback Data**: Before uploading files and clearing the composer, the original user input is captured:

   ```typescript
   const rollbackData = {
     messageText,
     images: [...images()],
     documents: [...documents()],
     audios: [...audios()],
   }
   ```

2. **Pass to Optimistic Store**: The rollback data is passed to `addOptimisticMessage()` for storage.

3. **Restore on Stop**: The `handleStopGeneration` function now calls `rollbackOptimisticMessage()` and restores all input fields:
   ```typescript
   const restoredData = rollbackOptimisticMessage()
   if (restoredData) {
     setMessage(restoredData.messageText)
     setImages(restoredData.images)
     setDocuments(restoredData.documents)
     setAudios(restoredData.audios)
     toast.info("Response stopped. Your message has been restored.")
   }
   ```

[back to top](#table-of-contents)

---

## Code References

- Frontend: [`src/hooks/useConversationHistory.tsx`](../../src/hooks/useConversationHistory.tsx) - Added RollbackData interface, extended store, added rollbackOptimisticMessage function
- Frontend: [`src/components/SendMessage.tsx`](../../src/components/SendMessage.tsx) - Capture rollback data on submit, restore on stop

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Preserving Original Input Across Async Operations

**Problem**: The user's input (text, images, documents, audio) is cleared after upload starts, but if the user stops the stream, they lose their original input.

**Solution**: Capture rollback data BEFORE the async upload operation begins, storing copies of all input fields. This ensures the original File objects and base64 strings are preserved even after the composer is cleared.

### Challenge 2: Handling All Attachment Types Generically

**Problem**: Users can attach images (as File objects or base64 data URLs from camera), PDFs, and audio files. All need to be restored correctly.

**Solution**: The `RollbackData` interface explicitly types each attachment array, and we use spread operators to create shallow copies that preserve the original references.

### Challenge 3: Avoiding Stale Rollback Data

**Problem**: If a stream completes successfully but rollback data isn't cleared, a later stop action on a new message might restore old data.

**Solution**: Both `finalizeOptimisticMessage` (on success) and `rollbackOptimisticMessage` (on stop) clear the rollback data atomically with their respective operations.

[back to top](#table-of-contents)

---

## Decisions Made

1. **No retry feature yet**: The plan explicitly defers retry functionality. Users can manually edit and re-send their restored message.

2. **No explicit file deletion on stop**: Orphaned uploaded files will be handled by background garbage collection, avoiding complex cleanup logic in the cancellation path.

3. **Shallow copy for rollback data**: Using spread operators (`[...images()]`) creates shallow copies, which is sufficient since File objects and strings are not mutated.

4. **Atomic store updates**: Using `setOptimisticStore({ current: ..., rollbackData: ... })` ensures both values are updated together, preventing race conditions.

5. **Toast feedback**: User sees "Response stopped. Your message has been restored." when input is successfully restored, providing clear feedback.

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Linting**: `bun lint` passed with no errors
- **TypeScript**: `bunx tsc --noEmit` passed with no type errors

### Manual Testing Recommended

Per the plan's verification checklist:

1. Send text-only message, stop mid-stream → verify text restored
2. Send with image attachment, stop → verify image preview restored
3. Send with PDF attachment, stop → verify PDF preview restored
4. Send with audio attachment, stop → verify audio preview restored
5. Send with mixed attachments, stop → verify all restored
6. Let stream complete normally → verify no stale rollback data

### Edge Cases to Test

- Stop during upload phase (before optimistic message created)
- Rapid stop button clicks
- Camera capture (base64) vs file upload (File object)

[back to top](#table-of-contents)

---

## Next Steps

1. **Manual testing**: Test all attachment types and edge cases per the verification plan
2. **Consider retry functionality**: Future enhancement to add a "Retry" button that re-sends the restored message automatically
3. **Handle upload-phase cancellation**: Currently if user stops during file upload (before optimistic message is created), rollback data may not be set
4. **Draft restoration**: Consider restoring to draft storage on cancellation so input persists across page reloads

[back to top](#table-of-contents)
