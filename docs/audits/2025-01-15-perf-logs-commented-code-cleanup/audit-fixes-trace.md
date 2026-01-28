# Fix Plan: Trace's Performance Logging Findings

**Source Audit**: trace-perf-logs.md
**Planner**: Planner-Trace
**Date**: 2025-01-15

---

## Summary

| Severity | Findings | Files | Est. LOC Changes |
|----------|----------|-------|------------------|
| 🔴 High | 2 | 2 | ~85 |
| 🟠 Medium | 6 | 6 | ~25 |
| 🟢 Low | 1 | 1 | ~2 |

**Total Files**: 9
**Total Est. LOC**: ~112
**Recommended Workers**: 2 (based on complexity)

---

## Work Packages

### Package 1: Core Infrastructure Files (High Priority)

**Assigned To**: Worker-1
**Files**:
- `/Users/peyton/code/ditto/ditto-app/src/lib/queryClient.ts` (~75 LOC changes)
- `/Users/peyton/code/ditto/ditto-app/src/lib/firebase.ts` (~10 LOC changes)

**Fixes**:

#### 1. **QueryClient.ts - Remove Entire perfLog System** (🔴 High)
   - **Location**: `/Users/peyton/code/ditto/ditto-app/src/lib/queryClient.ts:20-29`
   - **Current Code**:
   ```typescript
   // Performance tracking
   const perfLog = (label: string, startTime?: number) => {
     if (startTime !== undefined) {
       const duration = performance.now() - startTime
       console.log(`[QueryClient Perf] ${label}: ${duration.toFixed(2)}ms`)
       return duration
     } else {
       console.log(`[QueryClient Perf] ${label}`)
       return performance.now()
     }
   }
   ```
   - **Fix**: Remove the entire `perfLog` function and all 40+ calls to it throughout the file.

   **All perfLog calls to remove (with line numbers from source):**
   - Line 37: `const startTime = perfLog("IndexedDB availability check start")`
   - Lines 39-40: `const deferredStart = perfLog("Waiting for deferred access")` and `perfLog("Deferred access wait complete", deferredStart)`
   - Line 44: `perfLog("IndexedDB availability check complete (unavailable)", startTime)`
   - Line 57: `const startTime = perfLog("openDatabase start")`
   - Line 62: `perfLog("openDatabase complete (unavailable)", startTime)`
   - Line 67: `perfLog("openDatabase complete (cached)", startTime)`
   - Line 71: `const openStart = perfLog("Opening IndexedDB connection")`
   - Lines 78-79: `perfLog("IndexedDB open error", openStart)` and `perfLog("openDatabase complete (error)", startTime)`
   - Lines 88-89: `perfLog("IndexedDB connection opened", openStart)` and `perfLog("openDatabase complete (success)", startTime)`
   - Lines 94, 99: `const upgradeStart = perfLog("IndexedDB upgrade needed")` and `perfLog("IndexedDB upgrade complete", upgradeStart)`
   - Lines 113, 115, 119, 121, 123, 131-135, 139-140, 145: All getItem perfLog calls
   - Lines 151, 153, 157, 159, 162-163, 170-171, 175-176, 181: All setItem perfLog calls
   - Lines 187, 189, 193, 195, 197, 203-204, 207-208, 214: All removeItem perfLog calls
   - Lines 226, 237: QueryClient creation timing
   - Lines 247, 252: Persister creation timing
   - Line 276: Rehydration log

   **Refactored checkIndexedDBAvailable function** (after removing perfLog):
   ```typescript
   function checkIndexedDBAvailable() {
     if (dbChecked) return !dbUnavailable
     dbChecked = true
     if (typeof indexedDB === "undefined") {
       dbUnavailable = true
       console.warn(
         "IndexedDB not available in this browser. Query cache persistence disabled."
       )
       return false
     }
   }
   ```

   **Refactored openDatabase function** (after removing perfLog):
   ```typescript
   async function openDatabase(): Promise<IDBDatabase> {
     const available = checkIndexedDBAvailable()
     if (!available) {
       throw new Error("IndexedDB unavailable")
     }

     if (dbPromise) {
       return dbPromise
     }

     dbPromise = new Promise((resolve, reject) => {
       const request = indexedDB.open(DB_NAME, DB_VERSION)

       request.onerror = () => {
         dbPromise = null
         dbUnavailable = true
         reject(request.error)
       }

       request.onsuccess = () => {
         const db = request.result
         db.onclose = () => {
           dbPromise = null
         }
         resolve(db)
       }

       request.onupgradeneeded = (event) => {
         const db = (event.target as IDBOpenDBRequest).result
         if (!db.objectStoreNames.contains(STORE_NAME)) {
           db.createObjectStore(STORE_NAME)
         }
       }
     })

     return dbPromise
   }
   ```

   **Refactored indexedDBStorage.getItem** (after removing perfLog):
   ```typescript
   getItem: async (key: string): Promise<string | null> => {
     if (dbUnavailable) {
       return null
     }
     try {
       const db = await openDatabase()

       return new Promise((resolve, reject) => {
         const transaction = db.transaction(STORE_NAME, "readonly")
         const store = transaction.objectStore(STORE_NAME)
         const request = store.get(key)
         request.onsuccess = () => {
           resolve(request.result ?? null)
         }
         request.onerror = () => {
           reject(request.error)
         }
       })
     } catch {
       return null
     }
   },
   ```

   **Refactored indexedDBStorage.setItem** (after removing perfLog):
   ```typescript
   setItem: async (key: string, value: string): Promise<void> => {
     if (dbUnavailable) {
       return
     }
     try {
       const db = await openDatabase()

       return new Promise((resolve, reject) => {
         const transaction = db.transaction(STORE_NAME, "readwrite")
         const store = transaction.objectStore(STORE_NAME)
         const request = store.put(value, key)
         request.onsuccess = () => {
           resolve()
         }
         request.onerror = () => {
           reject(request.error)
         }
       })
     } catch {
       // Silently fail
     }
   },
   ```

   **Refactored indexedDBStorage.removeItem** (after removing perfLog):
   ```typescript
   removeItem: async (key: string): Promise<void> => {
     if (dbUnavailable) {
       return
     }
     try {
       const db = await openDatabase()

       return new Promise((resolve, reject) => {
         const transaction = db.transaction(STORE_NAME, "readwrite")
         const store = transaction.objectStore(STORE_NAME)
         const request = store.delete(key)
         request.onsuccess = () => {
           resolve()
         }
         request.onerror = () => {
           reject(request.error)
         }
       })
     } catch {
       // Silently fail
     }
   },
   ```

   **Refactored QueryClient and Persister creation** (after removing perfLog):
   ```typescript
   export const queryClient = new QueryClient({
     defaultOptions: {
       queries: {
         staleTime: ONE_HOUR_MS,
         gcTime: ONE_HOUR_MS,
         refetchOnWindowFocus: false,
         retry: 1,
       },
     },
   })

   export const persister = createAsyncStoragePersister({
     storage: indexedDBStorage,
     key: "ditto-solid-query",
   })
   ```

   **Remove the rehydration log at the end of file**:
   ```typescript
   // DELETE THESE LINES:
   // Log when rehydration is expected to start (when PersistQueryClientProvider mounts)
   if (typeof window !== "undefined") {
     perfLog("=== QueryClient Rehydration Process Starting ===")
   }
   ```

   - **Verification**: Build succeeds, no `[QueryClient Perf]` messages appear in browser console

---

#### 2. **Firebase.ts - Remove Initialization Timing Logs** (🔴 High)
   - **Location**: `/Users/peyton/code/ditto/ditto-app/src/lib/firebase.ts:7-19`
   - **Current Code**:
   ```typescript
   // Performance timing
   const firebaseInitStart = performance.now()

   // Initialize Firebase
   const app = initializeApp(firebaseConfig)
   console.log(
     `[PERF] Firebase initializeApp: ${(performance.now() - firebaseInitStart).toFixed(1)}ms`
   )

   export const auth = getAuth(app)
   console.log(
     `[PERF] Firebase getAuth: ${(performance.now() - firebaseInitStart).toFixed(1)}ms`
   )
   ```
   - **Fix**: Remove timing variable and both console.log statements:
   ```typescript
   // Initialize Firebase
   const app = initializeApp(firebaseConfig)

   export const auth = getAuth(app)
   ```
   - **Verification**: No `[PERF] Firebase` messages appear in browser console on app load

---

### Package 2: Component and API Files (Medium/Low Priority)

**Assigned To**: Worker-2
**Files**:
- `/Users/peyton/code/ditto/ditto-app/src/api/userContent.ts` (~1 LOC)
- `/Users/peyton/code/ditto/ditto-app/src/api/LLM.ts` (~2 LOC)
- `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/MemoriesNetworkGraph.tsx` (~5 LOC)
- `/Users/peyton/code/ditto/ditto-app/src/components/modals/Settings/Settings.tsx` (~2 LOC)
- `/Users/peyton/code/ditto/ditto-app/src/components/HomeScreen.tsx` (~1 LOC)
- `/Users/peyton/code/ditto/ditto-app/src/components/SendMessage.tsx` (~1 LOC)

**Fixes**:

#### 3. **userContent.ts - Remove Upload URL Log** (🟠 Medium)
   - **Location**: `/Users/peyton/code/ditto/ditto-app/src/api/userContent.ts:193`
   - **Current Code**:
   ```typescript
   console.log("Uploading to:", presignedResponse.uploadURL)
   ```
   - **Fix**: Delete this line entirely
   - **Verification**: No `Uploading to:` messages appear when uploading images

---

#### 4. **LLM.ts - Remove Stream Cancel Logs** (🟠 Medium)
   - **Location**: `/Users/peyton/code/ditto/ditto-app/src/api/LLM.ts:38, 48`
   - **Current Code**:
   ```typescript
   if (response.status === 404) {
     console.log("🛑 [LLM] No active stream to cancel")
     return false
   }
   // ...
   console.log("🛑 [LLM] Prompt stream cancelled successfully")
   return true
   ```
   - **Fix**: Remove both console.log statements:
   ```typescript
   if (response.status === 404) {
     return false
   }
   // ...
   return true
   ```
   - **Verification**: No stream cancel logs appear in console when stopping generation

---

#### 5. **MemoriesNetworkGraph.tsx - Remove Node Click Debugging Logs** (🟠 Medium)
   - **Location**: Lines 521, 527, 1568-1570, 1608-1610, 1751
   - **Current Code (5 instances)**:
   ```typescript
   // Line 521
   console.log("Node clicked (mobile):", nodeId)

   // Line 527
   console.log("Node clicked (desktop):", nodeId)

   // Lines 1568-1570
   console.log(
     "Opening chat message, selectedNodeForModal:",
     currentModal
   )

   // Lines 1608-1610
   console.log(
     "Rendering key subject modal for:",
     subjectData.subject
   )

   // Line 1751
   console.log("Going back to node stats")
   ```
   - **Fix**: Delete all 5 console.log statements entirely
   - **Verification**: No node click or modal debug messages appear in console

---

#### 6. **Settings.tsx - Remove Logout/Delete Logs** (🟠 Medium)
   - **Location**: `/Users/peyton/code/ditto/ditto-app/src/components/modals/Settings/Settings.tsx:32, 92`
   - **Current Code**:
   ```typescript
   // Line 32
   const handleLogout = () => {
     console.log("logging out")
     const hasSeenTOS = localStorage.getItem("hasSeenTOS")

   // Line 92
   await deleteUser(currentUser)
   console.log("Account deleted")
   clearStorage()
   ```
   - **Fix**: Remove both console.log statements:
   ```typescript
   // Line 32
   const handleLogout = () => {
     const hasSeenTOS = localStorage.getItem("hasSeenTOS")

   // Line 92
   await deleteUser(currentUser)
   clearStorage()
   ```
   - **Verification**: No "logging out" or "Account deleted" messages in console

---

#### 7. **HomeScreen.tsx - Remove PWA Flag Log** (🟢 Low)
   - **Location**: `/Users/peyton/code/ditto/ditto-app/src/components/HomeScreen.tsx:72`
   - **Current Code**:
   ```typescript
   if (forceReloadLazy) {
     console.log("App mounted after update - clearing force-reload-lazy flag")
     localStorage.removeItem("force-reload-lazy")
   ```
   - **Fix**: Remove the console.log statement:
   ```typescript
   if (forceReloadLazy) {
     localStorage.removeItem("force-reload-lazy")
   ```
   - **Verification**: No "App mounted after update" message in console

---

#### 8. **SendMessage.tsx - Guard Stop Generation Log** (🟢 Low)
   - **Location**: `/Users/peyton/code/ditto/ditto-app/src/components/SendMessage.tsx:184`
   - **Current Code**:
   ```typescript
   const handleStopGeneration = () => {
     if (isWaitingForResponse()) {
       console.log("🛑 [SendMessage] Stopping response generation")
       cancelPrompt()
   ```
   - **Fix**: Wrap with dev mode check using existing `devLog` utility:
   ```typescript
   const handleStopGeneration = () => {
     if (isWaitingForResponse()) {
       devLog("🛑 [SendMessage] Stopping response generation")
       cancelPrompt()
   ```
   - **Note**: Verify `devLog` is already imported at the top of the file. If not, add: `import { devLog } from "@/lib/utils"`
   - **Verification**: Log only appears in development mode

---

### Package 3: Optional - UpdateService Logger Review (Deferred)

**Status**: Deferred for future consideration
**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/updateService.ts`
**Reason**: The `[UpdateService]` logger is intentional for PWA debugging. The `info` level logs may be verbose but provide useful debugging for service worker issues. Consider adding a log level configuration in a future iteration.

---

## Fix Dependencies

All fixes in Package 1 and Package 2 are **independent** and can be done in any order. The only consideration:

- **SendMessage.tsx fix** requires verifying that `devLog` is imported. If not already imported, add the import statement.

---

## Verification Checklist

### After Package 1 (Worker-1):
- [ ] All `[QueryClient Perf]` logs removed from queryClient.ts
- [ ] All `[PERF] Firebase` logs removed from firebase.ts
- [ ] Lint passes: `bun run lint`
- [ ] Build succeeds: `bun run build`
- [ ] App loads correctly and IndexedDB caching still works

### After Package 2 (Worker-2):
- [ ] Upload URL log removed from userContent.ts
- [ ] Stream cancel logs removed from LLM.ts
- [ ] All node click debug logs removed from MemoriesNetworkGraph.tsx
- [ ] Logout/delete logs removed from Settings.tsx
- [ ] PWA flag log removed from HomeScreen.tsx
- [ ] Stop generation log guarded in SendMessage.tsx
- [ ] Lint passes: `bun run lint`
- [ ] Build succeeds: `bun run build`

### Final Verification:
- [ ] All high priority fixes implemented
- [ ] All medium priority fixes implemented
- [ ] All low priority fixes implemented
- [ ] No performance-related console.log statements appear in production build
- [ ] App functions correctly (login, chat, settings, memories graph)

---

## Notes

- The codebase has a well-designed `devLog` utility in `lib/utils.ts` that should be used for any dev-only logging
- Many logs in SendMessage.tsx are already properly guarded with dev checks - this pattern should be the standard
- The `console.warn` for IndexedDB unavailability in queryClient.ts should be kept as it's a legitimate warning about degraded functionality

---

_Plan created by Planner-Trace_

---

## Review Results

**Reviewer**: Reviewer-All
**Date**: 2025-01-15
**Overall Status**: ✅ All Fixed

### Finding Status

| Finding | Severity | Status | Notes |
|---------|----------|--------|-------|
| QueryClient.ts - perfLog system | 🔴 High | ✅ Fixed | All perfLog function and calls removed. File now 204 lines (was ~280) |
| Firebase.ts - init timing logs | 🔴 High | ✅ Fixed | Performance timing and `[PERF]` logs removed. File now 11 lines |
| userContent.ts - Upload URL log | 🟠 Medium | ✅ Fixed | `console.log("Uploading to:", ...)` removed |
| LLM.ts - Stream cancel logs | 🟠 Medium | ✅ Fixed | Both stream cancel console.logs removed |
| MemoriesNetworkGraph.tsx - Node click logs | 🟠 Medium | ✅ Fixed | All 5 debug console.log statements removed |
| Settings.tsx - Logout/delete logs | 🟠 Medium | ✅ Fixed | Both "logging out" and "Account deleted" logs removed |
| HomeScreen.tsx - PWA flag log | 🟢 Low | ✅ Fixed | PWA force-reload-lazy log removed |
| SendMessage.tsx - Stop generation log | 🟢 Low | ✅ Fixed | Changed from `console.log` to `devLog` (line 177) |

### Verification Commands

```bash
bun run lint → Passed (24 warnings, 0 errors - warnings are pre-existing unused variables)
bun run build → Passed (built in 5.34s, 73 precache entries)
```

### Search Verification

```bash
grep "[QueryClient Perf]" → No matches found ✅
grep "[PERF]" in src/lib → No matches found ✅
grep "perfLog" → No matches found ✅
grep "console.log" in MemoriesNetworkGraph.tsx → No matches found ✅
grep "console.log" in Settings.tsx → No matches found ✅
```

### Remaining Issues

None - all fixes from the trace-perf-logs.md audit have been successfully implemented.

---

_Reviewed by Reviewer-All_
