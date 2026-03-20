## Summary
- Make conversation history parsing resilient so one malformed conversation item no longer breaks the entire main ChatFeed query.
- Add compatibility support for legacy payload shape (`memories`) in addition to current `items` responses.
- Add focused tests for schema behavior (invalid item filtering + legacy response handling).

## Problem
- A malformed item in `/api/v2/users/{user_id}/conversations` causes Zod validation to fail for the full response.
- The query then errors and ChatFeed falls back to onboarding, which looks like "history disappeared" even though data still exists.

## Fix
- Parse raw response shape first (`items` or legacy `memories`).
- Validate each item independently with `MemorySchema.safeParse`.
- Keep valid items, drop invalid ones with a warning log.

## Validation
- `bun x vitest run src/hooks/useConversationHistory.test.ts`
