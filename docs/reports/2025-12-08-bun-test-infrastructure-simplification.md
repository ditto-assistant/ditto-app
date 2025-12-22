# Bun Test Infrastructure Simplification

**Author**: Peyton-Spencer\
**Date**: 2025-12-08\
**Topics Covered**: Bun test configuration, bunfig.toml, happy-dom, React Testing Library, dependency optimization

---

## Table of Contents

- [Overview](#overview)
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

This report documents the simplification of Ditto App's test infrastructure following an investigation into Bun's native testing capabilities. The goal was to reduce dev dependencies and eliminate the separate `happydom.ts` file. After a deep dive into Bun's documentation at `node_modules/bun-types/docs/**`, we determined that happy-dom is still required for React Testing Library (Bun provides Web APIs but not DOM). However, we successfully simplified the setup by consolidating files, using `bunfig.toml` for configuration, and removing deprecated dependencies.

[back to top](#table-of-contents)

---

## Key Accomplishments

- ✅ Created `bunfig.toml` - Bun's native configuration file for test setup
- ✅ Consolidated `happydom.ts` into `src/test-setup.ts` (one file instead of two)
- ✅ Simplified package.json test scripts (removed verbose CLI flags)
- ✅ Removed deprecated `@testing-library/react-hooks` package
- ✅ Deleted redundant `happydom.ts` from project root
- ✅ Verified all 43 tests still pass with 102 assertions
- ✅ Documented why happy-dom cannot be fully eliminated for React testing

[back to top](#table-of-contents)

---

## Technical Changes

### Bun Configuration via bunfig.toml

Created a new `bunfig.toml` configuration file that defines test preloading, timeout, and root directory. This is the idiomatic Bun way of configuring tests, replacing verbose CLI flags.

```toml
[test]
preload = ["./src/test-setup.ts"]
timeout = 10000
root = "src"
```

### Consolidated Test Setup

Merged the separate `happydom.ts` file into `src/test-setup.ts`, creating a single consolidated file that handles:

1. DOM environment via happy-dom (required for React Testing Library)
2. Global mocks for Firebase and external dependencies
3. Virtual module mocks (PWA register)

### Simplified Package Scripts

Before:

```json
"test": "bun test --preload ./happydom.ts --preload ./src/test-setup.ts",
"test:watch": "bun test --watch --preload ./happydom.ts --preload ./src/test-setup.ts",
"test:coverage": "bun test --coverage --preload ./happydom.ts --preload ./src/test-setup.ts"
```

After:

```json
"test": "bun test",
"test:watch": "bun test --watch",
"test:coverage": "bun test --coverage"
```

### Test File Cleanup

Updated `useMemoriesSearch.test.tsx` to:

- Remove direct import of `happydom.ts`
- Remove redundant Firebase mock definitions (now in preload)
- Add `/// <reference lib="dom" />` for TypeScript DOM type support
- Clean up organization with clear section comments

[back to top](#table-of-contents)

---

## Code References

### Files Created

- Configuration: [`bunfig.toml`](../../bunfig.toml) - Bun test runner configuration

### Files Modified

- Test Setup: [`src/test-setup.ts`](../../src/test-setup.ts) - Consolidated test setup with happy-dom and mocks
- Test File: [`src/hooks/useMemoriesSearch.test.tsx`](../../src/hooks/useMemoriesSearch.test.tsx) - Cleaned up test file
- Package: [`package.json`](../../package.json) - Simplified test scripts, removed deprecated dependency

### Files Deleted

- `happydom.ts` - Redundant file (functionality moved to test-setup.ts)

### Documentation Reviewed

- Bun Test Docs: `node_modules/bun-types/docs/test/index.mdx`
- Bun DOM Testing: `node_modules/bun-types/docs/test/dom.mdx`
- Bun Mocking: `node_modules/bun-types/docs/test/mocks.mdx`
- Bun Configuration: `node_modules/bun-types/docs/test/configuration.mdx`
- Bun CLAUDE.md: `node_modules/bun-types/CLAUDE.md`

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Can We Eliminate happy-dom?

**Problem**: The goal was to reduce dev dependencies and potentially eliminate happy-dom entirely, leveraging Bun's native capabilities.

**Solution**: After deep-diving into Bun's documentation at `node_modules/bun-types/docs/**`, we determined that:

- Bun provides native Web APIs: `File`, `fetch`, `Request`, `Response`, `WebSocket`, `ReadableStream`
- Bun does NOT provide DOM APIs: `document`, `window`, `HTMLElement`, etc.
- React Testing Library's `renderHook` and `render` require a DOM implementation
- happy-dom is the lightest option (jsdom is heavier, Playwright requires a browser)

The Bun documentation explicitly recommends happy-dom for DOM testing. There is no lighter alternative that provides what React Testing Library needs.

### Challenge 2: Multiple Preload Files

**Problem**: The original setup had two separate preload files (`happydom.ts` and `src/test-setup.ts`), requiring verbose CLI flags.

**Solution**: Consolidated everything into a single `src/test-setup.ts` file and used `bunfig.toml` for configuration. This provides:

- Single source of truth for test setup
- Cleaner CLI commands
- Standard Bun configuration approach

[back to top](#table-of-contents)

---

## Decisions Made

1. **Keep happy-dom**: After research, determined that happy-dom is necessary for React Testing Library and is the lightest DOM implementation available. Bun does not provide native DOM.

2. **Use bunfig.toml**: Adopted Bun's native configuration file over CLI flags for cleaner, more maintainable test configuration.

3. **Consolidate to single preload**: Merged `happydom.ts` into `src/test-setup.ts` to reduce file count and simplify the test infrastructure.

4. **Remove @testing-library/react-hooks**: This package is deprecated; its functionality is included in `@testing-library/react` v16+.

5. **Add TypeScript DOM reference**: Added `/// <reference lib="dom" />` directive to test files that use DOM APIs for proper TypeScript support.

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Unit Tests**: All existing utility function tests (formatNumber, utils)
  - Result: 28 test cases passing ✅
- **React Hook Integration Tests**: useMemoriesSearch hooks with mocked APIs
  - Result: 15 test cases passing ✅

- **Full Test Suite**: Ran complete test suite after changes
  - Result: 43 tests passing, 102 expect() calls ✅

### Iteration Cycles

| Iteration | Focus          | Changes                                        | Result                      |
| --------- | -------------- | ---------------------------------------------- | --------------------------- |
| 1         | Research       | Deep dive into Bun docs                        | Found happy-dom is required |
| 2         | Simplification | Created bunfig.toml, consolidated files        | All tests passing           |
| 3         | Cleanup        | Removed deprecated dep, deleted redundant file | Final verification passed   |

### Testing Coverage

- Files tested: 3 test files covering utilities and React hooks
- Test count: 43 tests with 102 assertions
- Gaps identified: UI component tests not yet implemented (noted in previous report)

[back to top](#table-of-contents)

---

## Dependencies & Breaking Changes

### Dependencies Removed

- **@testing-library/react-hooks** (v8.0.1) - Deprecated package; functionality is included in `@testing-library/react` v16+

### Dependencies Retained (With Rationale)

- **@happy-dom/global-registrator** (v20.0.11) - Required for DOM environment in React testing; Bun does not provide native DOM
- **happy-dom** (v20.0.11) - DOM implementation required by React Testing Library
- **@testing-library/react** (v16.3.0) - React component and hook testing utilities

### Breaking Changes

None - All changes are backward compatible. Test scripts still work identically.

[back to top](#table-of-contents)

---

## Next Steps

1. **Expand Test Coverage**: Add tests for UI components (ChatFeed, ChatMessage, modals, etc.)

2. **Test Other Hooks**: Add tests for useAuth, useUser, useConversationHistory, etc.

3. **Fix act() Warnings**: Address the React act() warnings appearing in some tests:

   ```
   An update to TestComponent inside a test was not wrapped in act(...)
   ```

4. **Consider Test Organization**: Potentially separate pure logic tests from DOM-dependent tests for faster test runs

5. **CI/CD Integration**: Add GitHub Actions workflow for running tests on PR

6. **Test Data Factories**: Create test utilities for consistent mock data generation

[back to top](#table-of-contents)
