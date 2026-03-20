## Summary
- Handle whitespace-only success bodies in `fetchDittoAPI` by treating `text.trim() === ""` as no-content.
- Treat HTTP `205 Reset Content` the same as `204`/`content-length: 0` for no-body success responses.
- Add a regression test covering `201` responses that include only whitespace.

## Why
`POST /api/v2/users` can return successful responses with effectively empty bodies. If the body contains only whitespace, JSON parsing still throws and breaks login/signup flows.

## Testing
- `bun x vitest run src/lib/fetchDittoAPI.test.ts`
