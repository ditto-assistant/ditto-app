## Summary
- add a user preference for chat input Enter key behavior, with options for `Enter sends` and `Enter adds line break`
- persist the setting to user preferences and local storage so the chosen behavior survives refreshes and loads quickly
- update send-flow tests and preference schema coverage for both keyboard modes

## Testing
- `npx vitest run src/api/getUser.test.ts src/api/userPreferences.test.ts src/components/SendMessage.test.tsx`
- `bun typecheck`
- `bun run build`
