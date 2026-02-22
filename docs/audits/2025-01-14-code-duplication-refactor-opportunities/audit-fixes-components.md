# Audit Fix Plan - Frontend Components Code Duplication

**Audit Source**: `/Users/peyton/code/ditto/ditto-app/docs/audits/2025-01-14-code-duplication-refactor-opportunities/codex-components.md`
**Plan Created**: 2025-01-14
**Recommended Workers**: 3

---

## Summary Table

| Issue                    | Files Affected | Estimated LOC Savings  | Effort | Priority |
| ------------------------ | -------------- | ---------------------- | ------ | -------- |
| Memory Fetching Logic    | 3              | ~60 LOC                | Low    | P1       |
| Vendor Icon Utility      | 3              | ~50 LOC                | Low    | P2       |
| formatTime Utility       | 3              | ~15 LOC                | Low    | P3       |
| Skeleton Pulse Animation | 4              | ~67 class replacements | Low    | P4       |
| Error Message Pattern    | 4              | ~8 LOC                 | Low    | P5       |
| MessageSkeleton Reuse    | 1              | ~15 LOC                | Low    | P6       |

**Total Estimated Impact**: ~148 LOC savings + 67 class simplifications

---

## Work Package 1: Memory Fetching Hook (Worker 1)

### Goal

Create a `useMemoryViewer` hook to consolidate the duplicated memory fetching and viewing logic found in 3 components.

### Files to Modify

#### 1.1 Create New Hook: `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoryViewer.ts`

Create this new file with the following content:

```typescript
import { createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { fetchSingleMemory } from "@/api/getSingleMemory"
import { useAuth } from "@/hooks/useAuth"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"

/**
 * Hook for viewing memory details. Consolidates the duplicated pattern of:
 * 1. Auth check
 * 2. Loading state management
 * 3. Fetch single memory
 * 4. Set pending memory for viewer
 * 5. Error handling
 */
export function useMemoryViewer() {
  const { user } = useAuth()
  const [loadingIds, setLoadingIds] = createSignal<Set<string>>(new Set())

  const isLoading = (pairID: string) => loadingIds().has(pairID)

  const viewMemory = async (pairID: string) => {
    const currentUser = user()
    if (!currentUser?.uid) {
      toast.error("You must be logged in to view memories")
      return
    }

    setLoadingIds((prev) => new Set(prev).add(pairID))
    try {
      const memoryResult = await fetchSingleMemory(currentUser.uid, pairID)

      if (memoryResult.err) {
        toast.error(memoryResult.err)
        console.error(memoryResult.err)
        return
      }

      if (memoryResult.ok) {
        setPendingMemory(memoryResult.ok)
      }
    } catch (error) {
      console.error("Error fetching memory:", error)
      const errorMessage =
        error instanceof Error ? error.message : "Failed to load memory"
      toast.error(errorMessage)
    } finally {
      setLoadingIds((prev) => {
        const next = new Set(prev)
        next.delete(pairID)
        return next
      })
    }
  }

  return {
    viewMemory,
    isLoading,
  }
}
```

#### 1.2 Update `/Users/peyton/code/ditto/ditto-app/src/components/chat-message/MemoryResultCard.tsx`

**Current code (lines 1-57)**:

- Remove imports: `fetchSingleMemory`, `setPendingMemory`, `useAuth`
- Remove local state: `const [isLoading, setIsLoading] = createSignal(false)`
- Remove entire `handleViewMemory` function (lines 29-57)

**Replace with**:

```typescript
// Add import
import { useMemoryViewer } from "@/hooks/useMemoryViewer"

// Inside component, replace useAuth and isLoading state with:
const { viewMemory, isLoading } = useMemoryViewer()

// Update handleViewMemory call to:
const handleViewMemory = () => {
  if (props.result.id) {
    viewMemory(props.result.id)
  }
}

// Update isLoading() calls to isLoading(props.result.id || "")
```

**Specific changes**:

- Line 4: Remove `import { fetchSingleMemory } from "@/api/getSingleMemory"`
- Line 6: Remove `import { useAuth } from "@/hooks/useAuth"`
- Line 7: Remove `import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"`
- Line 25: Remove `const { user } = useAuth()`
- Line 26: Remove `const [isLoading, setIsLoading] = createSignal(false)`
- Lines 29-57: Remove entire `handleViewMemory` function
- Add: `import { useMemoryViewer } from "@/hooks/useMemoryViewer"`
- Add: `const { viewMemory, isLoading } = useMemoryViewer()`
- Add simple handler: `const handleViewMemory = () => props.result.id && viewMemory(props.result.id)`
- Update line 72 `isLoading()` to `isLoading(props.result.id || "")`
- Update line 77 `isLoading()` to `isLoading(props.result.id || "")`
- Update line 79 `isLoading()` to `isLoading(props.result.id || "")`

#### 1.3 Update `/Users/peyton/code/ditto/ditto-app/src/components/chat-message/SeedMemoriesDisplay.tsx`

**Current code (lines 13-20, 132, 135, 167-199)**:

- Remove imports: `fetchSingleMemory`, `setPendingMemory`, `useAuth`
- Remove: `const { user } = useAuth()` (line 132)
- Remove: `const [loadingIds, setLoadingIds] = createSignal<Set<string>>(new Set())` (line 135)
- Remove entire `handleViewMemory` function (lines 167-199)

**Replace with**:

```typescript
// Add import
import { useMemoryViewer } from "@/hooks/useMemoryViewer"

// Inside SeedMemoriesDisplay component:
const { viewMemory, isLoading: isLoadingMemory } = useMemoryViewer()

// Pass viewMemory and isLoadingMemory to MemoryNode
```

**Specific changes**:

- Line 13: Remove `import { fetchSingleMemory } from "@/api/getSingleMemory"`
- Line 19: Remove `import { useAuth } from "@/hooks/useAuth"`
- Line 20: Remove `import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"`
- Line 132: Remove `const { user } = useAuth()`
- Line 135: Remove `const [loadingIds, setLoadingIds] = createSignal<Set<string>>(new Set())`
- Lines 167-199: Remove entire `handleViewMemory` function
- Add import and hook usage as shown above
- Update MemoryNode props to use `isLoadingMemory(props.pairID)` pattern

#### 1.4 Update `/Users/peyton/code/ditto/ditto-app/src/components/MarkdownRenderer.tsx`

**Current code (lines 3-6, 93, 102-138)**:

- Remove imports: `fetchSingleMemory`, `useAuth`, `setPendingMemory`
- Remove: `const { user } = useAuth()` (line 93)
- Replace memory link handling logic (lines 102-138) with hook usage

**Replace memory link handling with**:

```typescript
// Add import
import { useMemoryViewer } from "@/hooks/useMemoryViewer"

// Inside component:
const { viewMemory } = useMemoryViewer()

// Simplify memory link click handler (around line 109-138):
if (memoryButton && memoryButton.dataset.pairid) {
  e.preventDefault()
  e.stopPropagation()
  memoryButton.classList.add("loading")
  await viewMemory(memoryButton.dataset.pairid)
  memoryButton.classList.remove("loading")
  return
}
```

### Verification Steps

1. Run `bun lint` - ensure no errors
2. Test memory viewing from:
   - MemoryResultCard component (click "View" button)
   - SeedMemoriesDisplay component (click memory nodes)
   - MarkdownRenderer ditto://memory/ links
3. Verify toast error messages still appear on failures
4. Verify loading states work correctly

---

## Work Package 2: Vendor Icon Utility (Worker 2)

### Goal

Extract `getVendorIcon` and `VENDOR_COLORS` to a shared utility module.

### Files to Modify

#### 2.1 Create New File: `/Users/peyton/code/ditto/ditto-app/src/lib/vendor-utils.tsx`

```tsx
import { Bolt, Microchip } from "lucide-solid"
import { JSXElement } from "solid-js"
import { SiAnthropic, SiGoogle, SiOpenai, SiX } from "@/lib/brand-icons"
import { cn } from "@/lib/utils"
import { Vendor } from "@/types/llm"

/**
 * Vendor brand colors for consistent UI theming across model-related components.
 */
export const VENDOR_COLORS: Record<Vendor, string> = {
  google: "#4285F4",
  openai: "#00A67E",
  anthropic: "#5436DA",
  mistral: "#7A88FF",
  meta: "#0668E1",
  cerebras: "#FF4B4B",
  xai: "#000000",
}

/**
 * Returns the appropriate vendor icon component for a given vendor.
 * @param vendor - The vendor identifier
 * @param className - Optional additional CSS classes
 * @returns JSX element for the vendor icon, or null for unknown vendors
 */
export const getVendorIcon = (
  vendor: Vendor,
  className?: string
): JSXElement | null => {
  const props = {
    class: cn("w-full h-full", className),
  }

  switch (vendor) {
    case "google":
      return <SiGoogle {...props} />
    case "openai":
      return <SiOpenai {...props} />
    case "anthropic":
      return <SiAnthropic {...props} />
    case "xai":
      return <SiX {...props} />
    case "mistral":
      return <Bolt {...props} />
    case "meta":
      return <Bolt {...props} />
    case "cerebras":
      return <Microchip {...props} />
    default:
      return null
  }
}
```

#### 2.2 Update `/Users/peyton/code/ditto/ditto-app/src/components/model-preferences/ModelCard.tsx`

**Remove (lines 22-55)**:

- Lines 22-30: Remove `VENDOR_COLORS` constant
- Lines 32-55: Remove `getVendorIcon` function
- Line 14: Remove `SiAnthropic, SiGoogle, SiOpenai, SiX` from brand-icons import

**Add**:

```typescript
import { VENDOR_COLORS, getVendorIcon } from "@/lib/vendor-utils"
```

**Update icon call (line 145)**: Change from `{getVendorIcon(provider())}` to `{getVendorIcon(provider(), "text-white opacity-90")}`

#### 2.3 Update `/Users/peyton/code/ditto/ditto-app/src/components/model-preferences/ModelRow.tsx`

**Remove (lines 13-42)**:

- Lines 13-21: Remove `VENDOR_COLORS` constant
- Lines 23-42: Remove `getVendorIcon` function
- Line 5: Remove `SiAnthropic, SiGoogle, SiOpenai, SiX` from brand-icons import
- Line 1: Remove `Bolt, Microchip` from lucide-solid import (keep other icons)

**Add**:

```typescript
import { VENDOR_COLORS, getVendorIcon } from "@/lib/vendor-utils"
```

#### 2.4 Update `/Users/peyton/code/ditto/ditto-app/src/components/model-preferences/SelectedModel.tsx`

**Remove (lines 9-26)**:

- Lines 10-26: Remove `getVendorIcon` function
- Line 5: Remove `SiAnthropic, SiGoogle, SiOpenai, SiX` from brand-icons import
- Line 1: Remove `Bolt` from lucide-solid import (keep other icons)

**Add**:

```typescript
import { getVendorIcon } from "@/lib/vendor-utils"
```

**Update icon call (line 93)**: Change from `{getVendorIcon(provider())}` to `{getVendorIcon(provider(), "text-foreground")}`

### Verification Steps

1. Run `bun lint` - ensure no errors
2. Verify ModelCard displays correct vendor icons with white color
3. Verify ModelRow displays correct vendor icons with colored backgrounds
4. Verify SelectedModel displays correct vendor icons with foreground color
5. Test all vendor types: google, openai, anthropic, xai, mistral, meta, cerebras

---

## Work Package 3: Utility Functions and Tailwind Config (Worker 3)

### Goal

1. Add `formatTime` to time utilities
2. Add `skeleton-pulse` animation to Tailwind config
3. Create `getErrorMessage` utility
4. Refactor AppSkeleton to reuse MessageSkeleton

### Files to Modify

#### 3.1 Update `/Users/peyton/code/ditto/ditto-app/src/lib/time.ts`

**Add at end of file**:

```typescript
/**
 * Format seconds to MM:SS display format for audio/video players.
 * @param seconds - Time in seconds
 * @returns Formatted string like "1:05" or "12:30"
 */
export function formatMediaTime(seconds: number): string {
  if (!isFinite(seconds) || isNaN(seconds)) return "0:00"
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs.toString().padStart(2, "0")}`
}
```

#### 3.2 Update `/Users/peyton/code/ditto/ditto-app/src/components/AudioControlsOverlay.tsx`

**Remove (lines 19-25)**: Remove local `formatTime` function

**Add import**:

```typescript
import { formatMediaTime } from "@/lib/time"
```

**Update usages**:

- Line 189: Change `{formatTime(currentTime())}` to `{formatMediaTime(currentTime())}`
- Line 220: Change `{formatTime(duration())}` to `{formatMediaTime(duration())}`

#### 3.3 Update `/Users/peyton/code/ditto/ditto-app/src/components/chat-message/MessagePartsRenderer.tsx`

**Remove (lines 113-117)**: Remove local `formatTime` function inside AudioPlayer component

**Add import at top**:

```typescript
import { formatMediaTime } from "@/lib/time"
```

**Update usages**:

- Line 141: Change `{formatTime(currentTime())}` to `{formatMediaTime(currentTime())}`
- Line 153: Change `{formatTime(duration())}` to `{formatMediaTime(duration())}`

#### 3.4 Update `/Users/peyton/code/ditto/ditto-app/src/components/modals/ImageViewer.tsx`

**Remove (lines 140-144)**: Remove local `formatTime` function

**Add import**:

```typescript
import { formatMediaTime } from "@/lib/time"
```

**Update usages**:

- Line 325: Change `{formatTime(currentTime())}` to `{formatMediaTime(currentTime())}`
- Line 335: Change `{formatTime(duration())}` to `{formatMediaTime(duration())}`

#### 3.5 Update `/Users/peyton/code/ditto/ditto-app/tailwind.config.ts`

**Add to keyframes section (after line 72)**:

```typescript
"skeleton-pulse": {
  "0%, 100%": { opacity: "0.6" },
  "50%": { opacity: "0.3" },
},
```

**Add to animation section (after line 77)**:

```typescript
"skeleton-pulse": "skeleton-pulse 2s ease-in-out infinite",
```

#### 3.6 Update Skeleton Files

Replace all occurrences of `animate-[pulse_2s_ease-in-out_infinite]` with `animate-skeleton-pulse` in:

**`/Users/peyton/code/ditto/ditto-app/src/components/modals/skeletons/MemoriesSkeleton.tsx`**:

- 18 occurrences (lines 12, 13, 18, 19, 20, 21, 28, 29, 31, 32, 37, 38, 40, 41, 46, 47, 49, 50)

**`/Users/peyton/code/ditto/ditto-app/src/components/modals/skeletons/SettingsSkeleton.tsx`**:

- 18 occurrences (lines 46, 48, 49, 55, 56, 59, 60, 68, 69, 71, 73, 74, 80, 81, 86, 88, 89, 90)

**`/Users/peyton/code/ditto/ditto-app/src/components/modals/skeletons/PersonalitySkeleton.tsx`**:

- 25 occurrences (lines 13, 14, 16, 22, 24, 25, 27, 35, 38, 40, 41, 46, 48, 49, 50, 51, 60, 63, 65, 66, 71, 74, 75, 76, 77)

Use find/replace: `animate-[pulse_2s_ease-in-out_infinite]` -> `animate-skeleton-pulse`

#### 3.7 Create `/Users/peyton/code/ditto/ditto-app/src/lib/error-utils.ts`

```typescript
/**
 * Extract error message from unknown error type.
 * Useful for consistent error handling in catch blocks.
 *
 * @param error - The caught error (unknown type)
 * @param fallback - Fallback message if error is not an Error instance
 * @returns The error message string
 */
export function getErrorMessage(
  error: unknown,
  fallback = "An error occurred"
): string {
  return error instanceof Error ? error.message : fallback
}
```

#### 3.8 (Optional) Refactor error patterns

This is lower priority and can be done separately. Update the following files to use `getErrorMessage`:

- `/Users/peyton/code/ditto/ditto-app/src/components/WidescreenLayout.tsx` (line 170)
- `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/MemoriesDashboardContent.tsx` (line 190)

Note: The memory-related error patterns will be handled by Work Package 1's useMemoryViewer hook.

#### 3.9 Update `/Users/peyton/code/ditto/ditto-app/src/components/skeletons/AppSkeleton.tsx`

**Import MessageSkeleton**:

```typescript
import MessageSkeleton from "./MessageSkeleton"
```

**Replace ChatFeedSkeleton function (lines 68-89)** with:

```typescript
/** ChatFeed skeleton - reuses MessageSkeleton component */
const ChatFeedSkeleton: Component = () => {
  return (
    <main class="flex-1 min-h-0 overflow-hidden">
      <MessageSkeleton />
    </main>
  )
}
```

### Verification Steps

1. Run `bun lint` - ensure no errors
2. Run `bun run build` - ensure build succeeds
3. Test audio controls in AudioControlsOverlay - verify time displays correctly
4. Test audio player in MessagePartsRenderer - verify time displays correctly
5. Test audio player in ImageViewer - verify time displays correctly
6. Verify skeleton components still animate correctly with new class
7. Verify AppSkeleton shows correct message skeleton pattern

---

## Execution Notes

### Parallel Execution

- Work Packages 1, 2, and 3 can be executed in parallel by different workers
- No dependencies between packages

### Testing Requirements

After all packages complete:

1. Full lint check: `bun lint`
2. Full build: `bun run build`
3. Manual testing:
   - Memory viewing from all 3 source locations
   - Model preferences display with all vendor icons
   - Audio/video playback time formatting
   - Skeleton loading states in modals and app shell

### Rollback Plan

If any issues arise:

- Each work package's changes are isolated
- Revert specific package commits if needed
- Original code is preserved in git history

---

## Summary

| Work Package            | Worker | Files Created | Files Modified | Est. Time |
| ----------------------- | ------ | ------------- | -------------- | --------- |
| WP1: Memory Hook        | 1      | 1             | 3              | 30 min    |
| WP2: Vendor Utils       | 2      | 1             | 3              | 20 min    |
| WP3: Utilities/Tailwind | 3      | 1             | 8              | 40 min    |

**Total New Files**: 3
**Total Modified Files**: 14
**Estimated Total Time**: ~90 minutes (parallelized to ~40 minutes with 3 workers)
