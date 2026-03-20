## Summary
- Add a reasoning level selector that appears when the active model supports reasoning
- 3-level models (OpenAI o-series) map to Low / Med / High
- 5-level models map to Min / Low / Med / High / Max (ready for future models)
- Send `reasoningEffort` in the v2 prompt request body

### Changes
- `src/api/schemas/model.ts` — add `supportsReasoning` (bool) and `reasoningLevels` (number) to `LLMModelSchema`
- `src/lib/reasoning.ts` — reasoning level types, labels, and mapping helpers
- `src/components/ReasoningLevelSelector.tsx` — segmented pill control with Brain icon
- `src/components/SendMessage.tsx` — show selector when model supports reasoning, pass effort to `prompt()`
- `src/api/LLM.ts` — accept and forward `reasoningEffort` in request body
- Test fixtures updated for new schema fields

### Backend dependency
The backend v2 chat handler (`PromptV2Request`) does not yet read `reasoningEffort` — it will need a small addition to thread the field through to the LLM providers. The frontend sends it now so no second frontend change is needed once the backend lands.

## Test plan
- [ ] Select a model with `supportsReasoning: true` — reasoning level pills appear below the textarea
- [ ] Select a non-reasoning model — pills disappear
- [ ] Click different levels and verify the active pill highlights blue
- [ ] Send a message — verify `reasoningEffort` appears in the request body (Network tab)
- [ ] Typecheck (`bun typecheck`) passes
- [ ] Existing tests pass (`npx vitest run`)

🤖 Generated with [Claude Code](https://claude.com/claude-code)
