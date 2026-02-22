# Forge TypeScript Audit Report

**Auditor**: Forge (TypeScript Type Safety Auditor)
**Date**: 2026-01-18
**Scope**: ChatFeed.tsx and related type files
**Audit Focus**: TypeScript errors, missing type annotations, type mismatches

---

## Executive Summary

The TypeScript compiler identified **6 errors** in `ChatFeed.tsx`, all stemming from **inconsistent variable naming** after a refactoring pass. The type definition files (`types.ts` and `constants.ts`) are well-structured and error-free.

---

## Findings

### Critical (0)

None identified.

---

### High (2)

#### H-001: Undefined Variable `handleImageLoad` Referenced in Cleanup

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx`
**Line**: 384
**Error**: `TS2304: Cannot find name 'handleImageLoad'.`

**Evidence**:

```typescript
// Line 384 - in cleanup function
img.removeEventListener("load", handleImageLoad)
```

**Context**: The cleanup function references `handleImageLoad` to remove an event listener, but this function was never defined. Comments on lines 366-367 and 371-372 indicate that auto-scroll on image load was intentionally removed, but the cleanup code was not updated accordingly.

**Impact**: TypeScript compilation failure. If bypassed, would cause a runtime error when the cleanup function executes.

**Recommendation**: Either remove the entire cleanup block for image listeners (since images are no longer tracked for auto-scroll) or replace with a no-op if the intent is to track images for future use.

---

#### H-002: Variable Naming Inconsistency `_userScrollingImageRef` vs `__userScrollingImageRef`

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx`
**Lines**: 350, 354 (usage) vs 79, 194 (declaration)
**Error**: `TS2552: Cannot find name '_userScrollingImageRef'. Did you mean '__userScrollingImageRef'?`

**Evidence**:

```typescript
// Line 79 - declaration with double underscore
let __userScrollingImageRef = false

// Line 194 - usage with double underscore (correct)
__userScrollingImageRef = false

// Lines 350, 354 - usage with single underscore (incorrect)
_userScrollingImageRef = true // Error
_userScrollingImageRef = false // Error
```

**Impact**: TypeScript compilation failure. The variable is assigned but never read (the correct double-underscore version is read).

**Recommendation**: Rename all usages to match the declaration (`__userScrollingImageRef`).

---

### Medium (1)

#### M-001: Variable Naming Inconsistency `_userScrollingKeyboardRef` vs `__userScrollingKeyboardRef`

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx`
**Lines**: 406, 410, 423 (usage) vs 80, 195 (declaration)
**Error**: `TS2552: Cannot find name '_userScrollingKeyboardRef'. Did you mean '__userScrollingKeyboardRef'?`

**Evidence**:

```typescript
// Line 80 - declaration with double underscore
let __userScrollingKeyboardRef = false

// Line 195 - usage with double underscore (correct)
__userScrollingKeyboardRef = false

// Lines 406, 410 - usage with single underscore (incorrect)
_userScrollingKeyboardRef = true // Error
_userScrollingKeyboardRef = false // Error

// Line 423 - read with single underscore (incorrect)
if (_userScrollingKeyboardRef) return // Error
```

**Impact**: TypeScript compilation failure. The keyboard scroll tracking logic is completely broken - it assigns to a non-existent variable and reads from a non-existent variable.

**Recommendation**: Rename all usages to match the declaration (`__userScrollingKeyboardRef`).

---

### Low (2)

#### L-001: Unused Variables with Underscore Prefix Convention Confusion

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx`
**Lines**: 76, 84

**Evidence**:

```typescript
// Line 76 - setter kept, getter underscore-prefixed as "unused"
const [_isUserMessageAnchored, setIsUserMessageAnchored] = createSignal(false)

// Line 84 - declared but only used within clearAllScrollFlags
let _persistentManualScrollDuringStreamRef = false
```

**Context**: These use single underscore prefix to indicate "intentionally unused" per TypeScript convention. However, mixing single and double underscore prefixes throughout the file creates confusion about which variables are intentionally unused vs just misnamed.

**Impact**: Code maintainability. The underscore prefix convention is inconsistent, making it unclear which variables are intentionally unused vs accidentally misnamed.

**Recommendation**: Establish a consistent convention:

- Single underscore (`_`) for intentionally unused (TypeScript convention)
- No underscore for internal refs
- Document the convention in code comments

---

#### L-002: Duplicate Return Statement in Effect

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx`
**Lines**: 389-396

**Evidence**:

```typescript
// Lines 375-388: First return statement inside the if block
return () => {
  if (currentScrollContainer) {
    currentScrollContainer.removeEventListener("scroll", trackUserScrolling)
    // ... handleImageLoad issue
  }
  if (scrollTimer) clearTimeout(scrollTimer)
}

// Lines 391-396: Second return statement after the if block
return () => {
  if (streamingTimeoutRef) {
    clearTimeout(streamingTimeoutRef)
  }
}
```

**Impact**: The second return statement is unreachable code. Only the first cleanup function will ever execute.

**Recommendation**: Merge the cleanup logic into a single return statement at the effect level.

---

### Info (1)

#### I-001: Type Definitions are Well-Structured

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed/types.ts`

The type definitions file is well-organized with:

- Clear `Ref<T>` type definition for SolidJS
- Proper JSX imports
- Comprehensive `CustomScrollToBottomProps` interface
- Good documentation comments for each prop

No issues found in `types.ts` or `constants.ts`.

---

## Summary Table

| ID    | Severity | Description                                                 | Line(s)       |
| ----- | -------- | ----------------------------------------------------------- | ------------- |
| H-001 | High     | Undefined `handleImageLoad` in cleanup                      | 384           |
| H-002 | High     | `_userScrollingImageRef` vs `__userScrollingImageRef`       | 350, 354      |
| M-001 | Medium   | `_userScrollingKeyboardRef` vs `__userScrollingKeyboardRef` | 406, 410, 423 |
| L-001 | Low      | Underscore prefix convention confusion                      | 76, 84        |
| L-002 | Low      | Duplicate/unreachable return statement                      | 389-396       |
| I-001 | Info     | Type definitions well-structured                            | types.ts      |

---

## Verification Commands

To verify these findings:

```bash
cd /Users/peyton/code/ditto/ditto-app
bun tsc --noEmit
```

Expected output:

```
src/components/ChatFeed.tsx(350,9): error TS2552: Cannot find name '_userScrollingImageRef'. Did you mean '__userScrollingImageRef'?
src/components/ChatFeed.tsx(354,11): error TS2552: Cannot find name '_userScrollingImageRef'. Did you mean '__userScrollingImageRef'?
src/components/ChatFeed.tsx(384,45): error TS2304: Cannot find name 'handleImageLoad'.
src/components/ChatFeed.tsx(406,7): error TS2552: Cannot find name '_userScrollingKeyboardRef'. Did you mean '__userScrollingKeyboardRef'?
src/components/ChatFeed.tsx(410,9): error TS2552: Cannot find name '_userScrollingKeyboardRef'. Did you mean '__userScrollingKeyboardRef'?
src/components/ChatFeed.tsx(423,11): error TS2552: Cannot find name '_userScrollingKeyboardRef'. Did you mean '__userScrollingKeyboardRef'?
```

---

## Sign-Off

Types are the bedrock upon which reliable software is built. Six errors may seem minor, but each represents a crack in the foundation. The naming inconsistencies here (`_` vs `__`) suggest a refactoring was interrupted mid-stream. Complete the work - rename consistently, remove dead code, and the foundation will hold.

_Precision in types yields precision in execution._

-- Forge
