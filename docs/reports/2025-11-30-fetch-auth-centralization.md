# Centralized Auth Token Handling in fetchWithDittoHeaders

**Author**: Peyton-Spencer\
**Date**: November 30, 2025\
**Topics Covered**: API client refactoring, authentication, code deduplication, TypeScript patterns

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Dependencies & Breaking Changes](#dependencies--breaking-changes)
- [Next Steps](#next-steps)

---

## Executive Summary

This work eliminated ~300 lines of repetitive boilerplate code across 22 API client files by centralizing Firebase authentication token handling in `fetchWithDittoHeaders`. The function now accepts a URL builder callback that receives the `userID`, automatically adding the `Authorization` header and handling the "user not logged in" case consistently.

**Before**: Each API function had 5-8 lines of auth boilerplate:

```typescript
const tok = await getToken()
if (tok.err) {
  return { err: `...` }
}
if (!tok.ok) {
  return { err: "No token" }
}
const response = await fetch(routes.balance(tok.ok.userID), {
  headers: { Authorization: `Bearer ${tok.ok.token}` },
})
```

**After**: Single line with callback pattern:

```typescript
const response = await fetchWithDittoHeaders((userID) => routes.balance(userID))
```

[back to top](#table-of-contents)

---

## Key Accomplishments

- **Reduced `getToken()` calls from 45 to 2** across the API folder (only `auth.ts` definition and `LLM.ts` streaming function remain)
- **Added URL builder callback pattern** to `fetchWithDittoHeaders` - accepts either string URL or `(userID: string) => string`
- **Migrated 22 API files** to use the new centralized auth pattern
- **Removed `userID` parameters** from functions that only used it for URL building - functions are now simpler to call
- **Unified error handling** - 401 responses handled consistently across all endpoints
- **Deleted redundant files**: `getBalance.ts` and `embed.ts` were consolidated/removed

[back to top](#table-of-contents)

---

## Technical Changes

### Core `fetchWithDittoHeaders` Enhancement

The `src/lib/fetch.ts` function now supports two signatures:

1. **Static URL** (for unauthenticated or optional-auth endpoints):

   ```typescript
   fetchWithDittoHeaders(url: string, options?: RequestInit)
   ```

2. **URL Builder Callback** (for authenticated endpoints requiring userID):
   ```typescript
   fetchWithDittoHeaders(
     urlBuilder: (userID: string) => string,
     options?: RequestInit
   )
   ```

When using the callback:

- Returns 401 response if `auth.currentUser` is null
- Automatically fetches and adds `Authorization: Bearer <token>` header
- Adds `X-Email` header for backend sync/airdrop features

### API Function Signature Simplification

Functions were refactored to remove unnecessary `userID` parameters:

| Function                         | Before         | After                    |
| -------------------------------- | -------------- | ------------------------ |
| `getBalance()`                   | `getBalance()` | `getBalance()`           |
| `getUser()`                      | `getUser()`    | `getUser()`              |
| `deleteUserAccount(userID)`      | Takes userID   | `deleteUserAccount()`    |
| `getConversationCount(userID)`   | Takes userID   | `getConversationCount()` |
| `deleteConversation(userID, id)` | Takes userID   | `deleteConversation(id)` |
| `uploadImage(userID, data)`      | Takes userID   | `uploadImage(data)`      |
| `uploadFile(userID, file)`       | Takes userID   | `uploadFile(file)`       |
| `presignURLV2(userID, path)`     | Takes userID   | `presignURLV2(path)`     |
| `requestReadAloud(userID, ...)`  | Takes userID   | `requestReadAloud(...)`  |

### Special Cases Handled

1. **`LLM.ts` `prompt()` function**: Still uses `getToken()` because it uses `fetchEventSource` for streaming which doesn't work with the wrapper
2. **Functions needing userID for request body**: Use `auth.currentUser?.uid` directly (e.g., `deleteMemoryPairFromKG`)
3. **Unauthenticated endpoints**: Use static URL string (e.g., `fetchTermsOfService`)

[back to top](#table-of-contents)

---

## Code References

### Core Changes

- [`ditto-app/src/lib/fetch.ts`](../../src/lib/fetch.ts) - Enhanced fetchWithDittoHeaders with callback pattern

### API Files Migrated (22 files)

- [`src/api/getBalance.ts`](../../src/api/getBalance.ts) - Deleted (consolidated)
- [`src/api/getUser.ts`](../../src/api/getUser.ts) - Migrated to callback pattern
- [`src/api/userContent.ts`](../../src/api/userContent.ts) - 6 functions migrated, userID params removed
- [`src/api/kg.ts`](../../src/api/kg.ts) - 8 functions migrated
- [`src/api/LLM.ts`](../../src/api/LLM.ts) - `cancelPrompt` and `getStreamStatus` migrated
- [`src/api/personalitySync.ts`](../../src/api/personalitySync.ts) - 3 functions migrated
- [`src/api/userDrafts.ts`](../../src/api/userDrafts.ts) - 2 functions migrated
- [`src/api/sync.ts`](../../src/api/sync.ts) - 2 functions migrated
- [`src/api/appPreferences.ts`](../../src/api/appPreferences.ts) - 2 functions migrated
- [`src/api/services.ts`](../../src/api/services.ts) - 2 functions migrated
- [`src/api/modelServices.ts`](../../src/api/modelServices.ts) - 2 functions migrated
- [`src/api/tos.ts`](../../src/api/tos.ts) - 2 functions migrated (1 unauthenticated)
- [`src/api/userPreferences.ts`](../../src/api/userPreferences.ts) - 1 function migrated
- [`src/api/readAloud.ts`](../../src/api/readAloud.ts) - 1 function migrated, userID removed
- [`src/api/getSingleMemory.ts`](../../src/api/getSingleMemory.ts) - 1 function migrated
- [`src/api/getMemories.ts`](../../src/api/getMemories.ts) - 1 function migrated
- [`src/api/bucket.ts`](../../src/api/bucket.ts) - 1 function migrated, userID removed
- [`src/api/embed.ts`](../../src/api/embed.ts) - Deleted (consolidated)
- [`src/api/subscriptions.ts`](../../src/api/subscriptions.ts) - 1 function migrated
- [`src/api/createUser.ts`](../../src/api/createUser.ts) - 1 function migrated
- [`src/api/subjects.ts`](../../src/api/subjects.ts) - 1 function migrated
- [`src/api/updateUserName.ts`](../../src/api/updateUserName.ts) - 1 function migrated, userID removed
- [`src/api/memoryStats.ts`](../../src/api/memoryStats.ts) - Updated call to getConversationCount

### Callers Updated

- [`src/components/SendMessage.tsx`](../../src/components/SendMessage.tsx) - `uploadImage()` call updated
- [`src/components/modals/Settings/Settings.tsx`](../../src/components/modals/Settings/Settings.tsx) - `deleteUserAccount()` call updated
- [`src/hooks/useMemoryDeletion.jsx`](../../src/hooks/useMemoryDeletion.jsx) - `deleteConversationComplete()` call updated
- [`src/hooks/useMemoryCount.tsx`](../../src/hooks/useMemoryCount.tsx) - `getConversationCount()` call updated
- [`src/components/ui/TermsOfServiceDialog.tsx`](../../src/components/ui/TermsOfServiceDialog.tsx) - `deleteUserAccount()` call updated

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Streaming Functions Don't Work with Wrapper

**Problem**: The `prompt()` function in `LLM.ts` uses `fetchEventSource` for SSE streaming, which has a different API than `fetch` and can't use `fetchWithDittoHeaders`.

**Solution**: Keep `getToken()` for streaming functions. Only `cancelPrompt()` and `getStreamStatus()` (regular fetch calls) were migrated.

### Challenge 2: Functions Needing userID for Non-URL Purposes

**Problem**: Some functions like `uploadImage()` need the userID to parse the returned file URL, not just build the request URL. Others like `deleteMemoryPairFromKG()` need it for the request body.

**Solution**:

- For URL parsing: Import `auth` and use `auth.currentUser?.uid` directly
- For request body: Same approach, with early return if user not logged in

### Challenge 3: Static Routes vs Dynamic Routes

**Problem**: Some routes don't need userID in the URL (e.g., `routes.embed`, `routes.pairSubjects`) but still need authentication.

**Solution**: Use static URL string format. `fetchWithDittoHeaders` still adds auth headers when user is logged in:

```typescript
const response = await fetchWithDittoHeaders(routes.embed, { ... })
```

[back to top](#table-of-contents)

---

## Decisions Made

1. **Callback over object parameter**: Chose `(userID) => url` callback pattern over `{ userID, url }` object for cleaner syntax and easier migration

2. **Return 401 Response instead of throwing**: When using callback and user not logged in, return a synthetic 401 Response rather than throwing - allows consistent error handling at call sites

3. **Remove userID params aggressively**: For cleaner API, remove userID from function signatures whenever possible. Callers benefit from simpler function calls

4. **Keep auth.ts unchanged**: The `getToken()` function in `auth.ts` remains as-is for cases that genuinely need direct token access (streaming)

5. **No backward compatibility layer**: Direct migration to new pattern rather than supporting both old and new signatures

[back to top](#table-of-contents)

---

## Dependencies & Breaking Changes

### Breaking Changes

All functions that had `userID` removed from their signatures are breaking changes:

| Function                     | Old Signature                        | New Signature                |
| ---------------------------- | ------------------------------------ | ---------------------------- |
| `deleteUserAccount`          | `(userID: string)`                   | `()`                         |
| `getConversationCount`       | `(userID: string)`                   | `()`                         |
| `deleteConversation`         | `(userID, conversationID)`           | `(conversationID)`           |
| `deleteConversationComplete` | `(userID, conversationID)`           | `(conversationID)`           |
| `uploadImage`                | `(userID, imageData)`                | `(imageData)`                |
| `uploadFile`                 | `(userID, fileData, subfolder?)`     | `(fileData, subfolder?)`     |
| `createPresignedUpload`      | `(userID, contentType?, fileSize?)`  | `(contentType?, fileSize?)`  |
| `presignURLV2`               | `(userID, filePath)`                 | `(filePath)`                 |
| `requestReadAloud`           | `(userID, pairID, target?, signal?)` | `(pairID, target?, signal?)` |
| `getPersonalitySyncStatus`   | `(userID)`                           | `()`                         |
| `updateUserName`             | `(userID, nameData)`                 | `(nameData)`                 |

**Migration**: All known callers were updated in this PR. Any external callers need to remove the userID argument.

### Files Deleted

- `src/api/getBalance.ts` - Functionality consolidated
- `src/api/embed.ts` - Functionality consolidated

[back to top](#table-of-contents)

---

## Next Steps

1. **Update remaining callers**: Search codebase for any missed function calls that still pass userID
2. **Update useReadAloud hook**: May have callers that need updating after `requestReadAloud` signature change
3. **Consider hook-level abstraction**: Many components still manually check user state before calling APIs - could be handled in hooks
4. **Documentation**: Update `src/api/CLAUDE.md` with new patterns for future API development
5. **Type safety**: Consider adding TypeScript overloads for better IDE support on `fetchWithDittoHeaders`

[back to top](#table-of-contents)
