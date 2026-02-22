# TypeScript Go Compiler (tsgo) Migration

**Author**: Peyton-Spencer\
**Date**: 2025-01-10\
**Topics Covered**: TypeScript, tsgo, SolidJS, Build Tooling, Type Safety, Claude Hooks

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Dependencies & Breaking Changes](#dependencies--breaking-changes)
- [Next Steps](#next-steps)

---

## Executive Summary

Migrated the ditto-app frontend from the traditional JavaScript-based TypeScript compiler (tsc) to the new native Go-based compiler (tsgo), achieving **~6x faster type-checking performance** (4.65s → 0.77s). The migration involved updating TypeScript configuration for tsgo/SolidJS compatibility, fixing 12+ type errors caught by the stricter type checker, and improving type definitions throughout the codebase. A Claude hook was added to automatically run type checking after editing sessions.

[back to top](#table-of-contents)

---

## Key Accomplishments

- Installed and configured `@typescript/native-preview` (tsgo) package
- Updated `tsconfig.json` for tsgo and SolidJS compatibility
- Added Claude hook for automatic type checking on session stop
- Enabled tsgo in VS Code settings for faster IntelliSense
- Fixed 12+ type errors caught by stricter tsgo type checking
- Improved `Result<T>` type to be a proper discriminated union for better TypeScript narrowing
- Removed invalid `suspense: false` options from `createResource` calls (option doesn't exist)
- Updated solid-js from 1.9.4 to 1.9.10

[back to top](#table-of-contents)

---

## Technical Changes

### TypeScript Configuration Updates

Updated `tsconfig.json` with tsgo-compatible settings:

- **Removed**: `baseUrl` option (deprecated in TypeScript 7/tsgo)
- **Changed**: `moduleResolution` from `"Node"` to `"bundler"` (recommended for Vite projects)
- **Changed**: `esModuleInterop` from `false` to `true` (per SolidJS docs)
- **Changed**: Paths format from `["src/*"]` to `["./src/*"]` (required by tsgo)

### Type Definition Improvements

**Result<T> Type** - Changed from loose optional properties to proper discriminated union:

```typescript
// Before - TypeScript couldn't narrow
export type Result<T> = {
  ok?: T
  err?: string
}

// After - TypeScript narrows correctly
export type Result<T> = { ok: T; err?: never } | { ok?: never; err: string }
```

**SolidJS JSX Extensions** - Added type declarations for `prop:*` attributes:

```typescript
declare module "solid-js" {
  namespace JSX {
    interface ExplicitProperties {
      value?: string | number | readonly string[]
      checked?: boolean
      selected?: boolean
      // ... more properties
    }
  }
}
```

### Code Fixes

- **Removed invalid options**: `{ suspense: false }` from `createResource` calls (option doesn't exist in SolidJS)
- **Fixed prop types**: Added `class` prop to `ReadAloudButtonProps`
- **Fixed event handlers**: Simplified `PointerEvent` type handling in `button.tsx`
- **Fixed accessors**: Created `hasError()` accessor in `TermsOfServiceDialog` for proper reactivity
- **Fixed redundant checks**: Removed unreachable type comparison in `FeedbackModal`
- **Fixed test mocks**: Properly typed `useAuth` mock to allow `null` user

### Build Tooling

Added Claude hook to run type checking automatically:

```json
{
  "hooks": {
    "Stop": [
      {
        "matcher": "",
        "hooks": [
          { "type": "command", "command": "bun check:fix" },
          { "type": "command", "command": "bun typecheck" }
        ]
      }
    ]
  }
}
```

[back to top](#table-of-contents)

---

## Code References

### Configuration Files

- [`ditto-app/tsconfig.json`](../../ditto-app/tsconfig.json) - Updated for tsgo compatibility
- [`ditto-app/package.json`](../../ditto-app/package.json) - Added tsgo scripts and dependency
- [`ditto-app/.vscode/settings.json`](../../ditto-app/.vscode/settings.json) - Enabled tsgo in VS Code
- [`ditto-app/.vscode/extensions.json`](../../ditto-app/.vscode/extensions.json) - Added TypeScript Native Preview extension recommendation
- [`ditto-app/.claude/settings.json`](../../ditto-app/.claude/settings.json) - Added typecheck hook
- [`ditto-app/.github/workflows/ci.yml`](../../ditto-app/.github/workflows/ci.yml) - Added typecheck job to CI

### Type Definitions

- [`ditto-app/src/types/common.ts`](../../ditto-app/src/types/common.ts) - Fixed Result<T> discriminated union
- [`ditto-app/src/types/solid-js.d.ts`](../../ditto-app/src/types/solid-js.d.ts) - Added SolidJS JSX type extensions

### Components Fixed

- [`ditto-app/src/App.tsx`](../../ditto-app/src/App.tsx) - Removed invalid suspense option, updated comments
- [`ditto-app/src/components/modals/LazyModal.tsx`](../../ditto-app/src/components/modals/LazyModal.tsx) - Removed invalid suspense option
- [`ditto-app/src/components/ui/button.tsx`](../../ditto-app/src/components/ui/button.tsx) - Fixed PointerEvent type
- [`ditto-app/src/components/ui/TermsOfServiceDialog.tsx`](../../ditto-app/src/components/ui/TermsOfServiceDialog.tsx) - Added hasError() accessor
- [`ditto-app/src/components/modals/FeedbackModal.tsx`](../../ditto-app/src/components/modals/FeedbackModal.tsx) - Removed redundant type check
- [`ditto-app/src/components/ReadAloudButton.tsx`](../../ditto-app/src/components/ReadAloudButton.tsx) - Added class prop
- [`ditto-app/src/components/MarkdownRenderer.tsx`](../../ditto-app/src/components/MarkdownRenderer.tsx) - Removed unnecessary non-null assertion

### Hooks Fixed

- [`ditto-app/src/hooks/useAuth.tsx`](../../ditto-app/src/hooks/useAuth.tsx) - Removed invalid suspense option
- [`ditto-app/src/hooks/useMemoriesSearch.test.tsx`](../../ditto-app/src/hooks/useMemoriesSearch.test.tsx) - Fixed mock types

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: tsconfig.json Compatibility

**Problem**: tsgo rejected the existing tsconfig with errors about deprecated `baseUrl` option and non-relative paths.

**Solution**: Removed `baseUrl`, changed paths to use relative format (`["./src/*"]`), and updated `moduleResolution` to `"bundler"`.

### Challenge 2: Non-Existent `suspense` Option

**Problem**: Code was using `{ suspense: false }` with `createResource`, but this option doesn't exist in SolidJS types OR at runtime.

**Solution**: Verified via official SolidJS documentation that the option doesn't exist. Removed all instances and updated misleading comments.

### Challenge 3: TypeScript Type Narrowing for Result<T>

**Problem**: The `Result<T>` type used optional properties (`ok?: T, err?: string`), so TypeScript couldn't narrow the type after checking for errors.

**Solution**: Changed to a proper discriminated union: `{ ok: T; err?: never } | { ok?: never; err: string }`. Now TypeScript correctly narrows `ok` to `T` after checking `"err" in result`.

### Challenge 4: SolidJS `prop:*` Directive Types

**Problem**: tsgo complained about `prop:value` attribute not existing on textarea elements.

**Solution**: Added type declarations extending `JSX.ExplicitProperties` to include common prop attributes.

### Challenge 5: Test Mock Types

**Problem**: Test mocks for `useAuth` didn't allow `null` user, causing type errors when testing unauthenticated scenarios.

**Solution**: Properly typed the mock function return type to include `| null` for the user accessor.

[back to top](#table-of-contents)

---

## Decisions Made

| Decision                                   | Rationale                                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------- |
| Use `moduleResolution: "bundler"`          | Recommended by TypeScript 7/tsgo for Vite projects; `"Node"` is deprecated      |
| Remove `suspense: false` entirely          | Option doesn't exist - was likely copied from outdated examples or never worked |
| Use discriminated union for Result<T>      | Enables proper TypeScript narrowing, eliminates need for non-null assertions    |
| Keep `class` prop naming (not `className`) | SolidJS convention; more consistent with HTML                                   |
| Add type declarations file for SolidJS     | Cleaner than inline type assertions; reusable across codebase                   |
| Run typecheck in Claude hook               | Catches type errors immediately after editing; ~10x faster with tsgo            |

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Type Checking**: Ran `bun typecheck` (tsgo) after each change
  - Result: All 12+ initial errors resolved ✅
- **Build Verification**: Confirmed Vite build still works (unaffected by tsgo)
  - Result: Build passes ✅
- **Unit Tests**: Attempted to run useMemoriesSearch tests
  - Result: Tests require Firebase configuration (pre-existing issue, not caused by migration)

### Iteration Cycles

| Iteration | Focus                  | Changes                                   | Result          |
| --------- | ---------------------- | ----------------------------------------- | --------------- |
| 1         | Install tsgo           | Added package, scripts                    | tsconfig errors |
| 2         | Fix tsconfig           | Removed baseUrl, updated paths            | 36 type errors  |
| 3         | SolidJS config         | Updated moduleResolution, esModuleInterop | 25 errors       |
| 4         | Fix type errors        | Multiple component fixes                  | 12 errors       |
| 5         | Remove suspense option | Verified doesn't exist, removed           | 8 errors        |
| 6         | Fix remaining errors   | Result type, test mocks                   | 0 errors ✅     |

### Testing Coverage

- Type checking: 100% of TypeScript files via tsgo
- Unit tests: Blocked by Firebase configuration (not related to this migration)
- Manual testing: Not performed (type-only changes)

### Performance Benchmark

| Compiler     | Time    | CPU Usage | Notes                            |
| ------------ | ------- | --------- | -------------------------------- |
| tsc --noEmit | 4.65s   | 140%      | Traditional JS-based compiler    |
| tsgo -p .    | 0.77s   | 407%      | Native Go-based compiler         |
| **Speedup**  | **~6x** | -         | Better parallelization with tsgo |

[back to top](#table-of-contents)

---

## Dependencies & Breaking Changes

### Dependencies Added

- `@typescript/native-preview` - 7.0.0-dev.20260109.1 - Native Go-based TypeScript compiler for 10x faster type checking

### Dependencies Updated

- `solid-js` - 1.9.4 → 1.9.10 - Updated to latest stable for better type definitions

### Breaking Changes

- **Result<T> type change**: Code that relied on `result.ok` or `result.err` being optional may need updates. The new discriminated union is stricter but provides better type safety.

- **Removed suspense option**: Any code relying on `{ suspense: false }` in `createResource` was already broken (option never existed). No actual behavior change.

[back to top](#table-of-contents)

---

## Next Steps

1. ~~**Enable tsgo in CI**~~: ✅ Added `typecheck` job to CI workflow
2. **Update other Result<T> usages**: Audit codebase for other places using non-null assertions with Result type
3. **Document tsgo configuration**: Add notes to CLAUDE.md about tsgo-specific requirements
4. **Monitor VS Code extension**: The TypeScript (Native Preview) extension may need periodic updates

[back to top](#table-of-contents)

---

## Appendix: SolidJS 2.0 Considerations

SolidJS 2.0 is currently in experimental preview (versions 2.0.0-experimental.0 through 2.0.0-experimental.12 as of January 2025). Potential benefits for TypeScript:

- **Improved type inference**: Better generic handling for components
- **Enhanced JSX types**: More accurate prop typing for native elements
- **Better Suspense types**: May include proper typing for resource options

**Migration considerations:**

- Breaking changes expected in component APIs
- Some patterns may need refactoring
- Recommend waiting for stable release before adoption
- Monitor [SolidJS GitHub releases](https://github.com/solidjs/solid/releases) for updates

**Current recommendation**: Stay on SolidJS 1.9.x stable until 2.0 reaches release candidate status.

[back to top](#table-of-contents)
