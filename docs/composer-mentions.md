# Composer `@` Mentions

The chat composer (`src/components/SendMessage.tsx` and `src/components/RepoMentionPopover.tsx`) provides a unified `@` mention menu for targeting agents, workspace people, readable spaces, connected apps, workflows, files, MCP servers, and GitHub repositories.

## Supported Mention Kinds

| Kind          | Wire Field                                 | Serialized Token         | Feature Flag                      |
| ------------- | ------------------------------------------ | ------------------------ | --------------------------------- |
| `agent`       | `mentions` (`MessageMention`)              | `@agent:<slug>--<id>`    | `agent_mentions`                  |
| `user`        | `mentions` (`MessageMention`)              | `@user:<slug>--<uid>`    | `agent_mentions`                  |
| `space`       | `contextMentions` (`PromptContextMention`) | `@space:<alias>`         | `space_mentions` (off by default) |
| `app`         | `contextMentions`                          | `@app:<slug>`            | Always on (policy-filtered)       |
| `workflow`    | `contextMentions`                          | `@workflow:<slug>-<id8>` | Always on (policy-filtered)       |
| `artifact`    | `contextMentions`                          | `@file:<slug>--<uuid>`   | Always on                         |
| `mcp_server`  | `contextMentions`                          | `@mcp:<slug>-<id8>`      | Always on (policy-filtered)       |
| `github_repo` | `contextMentions`                          | `@repo:<owner/repo>`     | Always on (policy-filtered)       |
| `memory`      | `contextMentions`                          | `@memory:<shareId>`      | Memory references                 |

## Space Mentions (`space_mentions`)

When `FLAG_SPACE_MENTIONS` (`space_mentions`) is enabled:

1. **Autocomplete**: Typing `@` in a normal chat composer includes a **Spaces** group backed by `useCachedAccessibleKnowledgeGraphs()` (`GET /api/v5/knowledge-graphs`). Only readable spaces (`canRead !== false`) are offered. Inside a shared company space, only spaces in that same company are offered so mentions never pull personal spaces into a shared transcript.
2. **Visible Scope Chip**: Selecting a space inserts its inline mention token (`@<alias>`) and displays a visible scope chip (`data-testid="composer-space-scope-chip"`) above the composer showing the active space name, alias, a `Read-only` badge when `canWrite` is false, and a remove button. At most one space scope is active per turn; selecting a different space replaces the previous space mention.
3. **Submission and Rehydration**: `serializeComposerMentions` converts the display token into `@space:<alias>` and sends `{ type: "space", id: "<alias>", token: "@space:<alias>" }` in `contextMentions`. Unambiguous bare handles typed directly (such as `@crm` or `@ditto/crm`) are rehydrated by `rehydrateSpaceMentions` (`src/lib/spaceMentions.ts`) only when they uniquely match one readable space and do not collide with an addressable agent or user. Ambiguous or unknown handles remain plain text so the backend falls back to normal agent mention behavior and explains why.
4. **Message Rendering**: `ContextMentionText` (`src/components/ContextMentionText.tsx`) and `MarkdownRenderer` (`src/components/MarkdownRenderer.tsx`) render `@space:<alias>` tokens as styled space mention chips via `resolveContextMentionDisplay` and `decorateContextMentionsForMarkdown` (`src/lib/contextMentionPresentation.ts`).
5. **Flag Off**: When `space_mentions` is off (the default), spaces are excluded from the `@` menu, no space scope chip is rendered, and no space rehydration runs.
