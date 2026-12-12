@AGENTS.md

# Claude-specific directions

- **Browser debugging:** prefer targeted `console.log` geometry/timing checks over screenshots, hard-refresh (`Cmd+Shift+R`) between dev runs to avoid stale Vite HMR modules, and capture scroll measurements during streaming rather than after completion.
- **Solid 2 `Show` lifetimes:** `Show` disposes its child scope when falsy (`Show keyed` also remounts on value identity change). Keep state that must survive disposal in the parent and use `For keyed={message => message.id}`. See `.agents/skills/solidjs-patterns/rules/ditto.md`.
- **Workspaces & previews:** work in an isolated branch/worktree (never directly in a shared checkout), pin backend previews with `[backend:<branch>]` (retired `[backend:staging-N]` markers fail), run repository checks (`bun run typecheck`, `bun run lint`, `bun run format:check`, affected tests), and treat merge, deploy, and live verification as separate evidence.
