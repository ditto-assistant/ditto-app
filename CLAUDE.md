@AGENTS.md

# Claude-specific directions

## Delegating to Codex (gpt-5.5)

- If computer use is helpful for completing or verifying work, shell out to gpt-5.5 with Codex.
- Delegate token-hungry, well-defined, engineering-heavy tasks to Codex via `codex exec` (Bash tool): bulk/mechanical work like clear-spec implementation, data analysis, migrations, whole-codebase sweeps.
- Keep taste-heavy work (UI/UX, copy, API design) and anything needing conversation context with Claude.
- Use the `codex` skill from ditto-internal-skills for the full playbook (prompt template, `--output-last-message` capture, workflow wrapper pattern, verification).
- Verify Codex output with this repo's own checks before reporting back; use the `[codex]` PR-title prefix for commits produced from Codex output.

## Chrome-Based Testing Guidelines

When using Claude agent for browser-based testing, follow these guidelines for reliable debugging:

### Use Console Logs Over Visual Inspection

Due to the latency of the Claude agent taking screenshots and processing them, rely on `console.log` statements for precise debugging rather than visual inspection. Console logs provide:

- Exact numeric values (e.g., `elementBottomInContainer: 15.953125`)
- Timing information that screenshots miss
- State at specific moments during streaming/animation

```typescript
// Add targeted logging for debugging
console.log("[DEBUG] spacer created", {
  spacerHeight,
  elementBottom: targetElement.getBoundingClientRect().bottom,
  containerTop: scrollContainer.getBoundingClientRect().top,
})
```

### Hard Refresh Between Test Runs

**Always use Cmd+Shift+R (hard refresh) between test runs** to rule out Vite HMR (Hot Module Replacement) issues.

- Regular refresh may leave multiple module versions running simultaneously
- HMR can cause misleading behavior that won't occur in production
- If you see `?t=TIMESTAMP` in module URLs with different timestamps, HMR is causing issues
- Hard refresh is more reliable than regular refresh for getting a clean slate

**Common HMR pitfall**: A bug that appears during development (e.g., spacer recreation loops) may actually be an HMR artifact, not a production bug.

### Screenshot Timing Matters

For scroll behavior testing, capture screenshots **during streaming**, not after completion:

- After streaming completes, animations settle and spacers collapse
- The final state may look different from the mid-stream behavior you're testing
- Use `getBoundingClientRect()` logging to verify positions during streaming

### SolidJS Show Block Scope Issues

Variables defined inside `<Show>` blocks get reset when the block re-renders:

```typescript
// Bad: hasScrolledInitially resets on each Show re-render
<Show when={optimisticMessage()}>
  {(() => {
    let hasScrolledInitially = false  // Resets when optimisticMessage updates!
    // ...
  })()}
</Show>

// Good: Track at component level, survives re-renders
let spacerCreatedForMessageId: string | null = null  // Outside Show block

<Show when={optimisticMessage()}>
  {(() => {
    if (spacerCreatedForMessageId === currentMessageId) return  // Skip duplicate
    spacerCreatedForMessageId = currentMessageId
    // ...
  })()}
</Show>
```

## Isolated Worktrees, Staging, and PR Previews

- Never implement directly in the shared repo clone. Create task worktrees under `/Users/omarbarazanji/code/omar-workspace/` from the current `origin/main`, one branch/worktree per independently reviewable PR.
- Before rebasing or removing a worktree, preserve unrelated files in a clearly named stash and verify `git status --short` is clean. Remove the task worktree when its PR closes; never discard another task's stash.
- For backend changes, deploy with the repository staging workflow and select an explicit staging slot. Verify the workflow, migrations, target service, and a live health/auth response.
- Pin a frontend PR preview to that backend by adding `[backend:staging-N]` to the PR title. Editing the marker rebuilds the Firebase preview with that backend compiled in.
- Treat backend deployment, frontend preview deployment, CI, mergeability, and runtime QA as separate evidence. Report the exact staging slot and preview URL.
- Run repository-native checks: `go tool xgo test -short` for backend packages and the relevant Bun lint, typecheck, unit, simulator-stability, and simulator-scroll checks for frontend changes.
- Merge coordinated changes backend-first unless compatibility requires another order, then watch post-merge `main` CI and deployment workflows to completion.
