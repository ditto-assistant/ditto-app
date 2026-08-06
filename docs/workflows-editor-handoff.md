# Handoff: finalize the Workflows editor — one page, one route

## STATUS — done (2026-07-22), pending the authenticated E2E pass

The consolidation is implemented and verified green (`tsc`, `oxlint`,
`oxfmt --check`, `bun run build`, and the 73 workflow/recipe vitest cases). What
changed:

- **One editor, one route.** `WorkflowEditor` is now the ONLY editor. It owns the
  name, schedule, single Save, and draft autosave for BOTH the simple step list
  and the graph editor. The graph editor is an **in-place expansion** of the same
  page (a "Graph editor" region that toggles with the simple list via `hidden`,
  so switching back and forth never loses work).
- **`RecipeForm` gained `embedded` + `onReady`.** When embedded it renders only
  the graph body (inputs + flow canvas) — no header, name field, generate card,
  templates, or save bar — and reports its live spec + validity through a
  `RecipeFormHandle`. Nested-form invalidity avoided by rendering a `div` (not a
  `form`) when embedded.
- **Templates + graph edits route through the editor.** Graph templates seed
  `WorkflowEditor.seedAdvancedSpec` (open straight into the inline graph editor);
  editing an existing multi-step workflow fetches the recipe and seeds the same
  path (`recipeToWriteSpec`), so **edit → advanced updates in place** (no more
  recreate, no `redit=` route).
- **Autosave in the simple editor** (issue #2): `WorkflowEditor` uses
  `useFormDraft` for new workflows (simple AND graph), surfaces `lastError`.
- **Synthesis** (issue #4): linear drafts fill the step list; branchy drafts open
  the inline graph editor; empty synthesis is handled with a message.
- **Dead code removed** (issue #5, partial): the surface's `automationForm` /
  `recipeForm` `useDraftFormRoute` routes, their render branches, `handlePromote`,
  `openRecipeCanvas`, `graphSeed`, and the `AutomationForm`/`RecipeForm` imports
  in `WorkflowsSurface.tsx`. Relabeled the plain-English "recipe" strings now
  visible inside the embedded graph editor to "workflow".

**Left intentionally (low value / higher risk on a shared component):** the
now-inert `workflow` / `onPromoteToGraph` / `onEditSteps` prop path in
`AutomationForm.tsx`. No caller passes them, so the branches never render; the
form is still used by the in-chat approval card + `AutomationDetail`, which I
can't E2E, so I left it untouched rather than risk that UX. `useDraftFormRoute`
is now unused by app code but kept (tested, generic reusable hook).

**Still needs the user:** the authenticated E2E pass on
`?apiBase=staging-api-6` (create a 1-step scheduled workflow → add a 2nd step →
open the graph editor → save → edit → drop the schedule → save). I can drive the
browser once you're logged in.

---

## Your goal (from the user)

Finish consolidating the **Workflows** feature so **creating and editing a
workflow happens entirely on ONE page and ONE route** — no navigation to a
separate editor for "advanced," and the open items below closed. A workflow =
"a unit of work that's 1 step or more, composed of agentic or code steps," with
an optional schedule.

The prior session already unified Recipes + Automations into a single Workflows
surface and a single-page `WorkflowEditor`; several rough edges remain (below).
**Do the actual implementation** — this doc is only the map.

## Where things are

- **Repo:** `/home/tetra/projects/ditto-app`
- **Branch:** `feat/recipe-graph-engine` (FE). Currently **7 commits ahead of
  `origin`, not pushed.** Do NOT push without the user asking.
- **Companion backend branch:** `/home/tetra/projects/backend` @
  `feat/recipe-graph-engine` (the recipe graph engine; PR #2018). The FE Workflows
  work needs **no** backend change so far, but the user said "modify backend as
  needed" — see the "Backend option" note under open issue #1.
- **Dev server:** running at `http://localhost:3000/`. Point at the deployed
  backend with `http://localhost:3000/?apiBase=staging-api-6`. Hard-refresh
  (Cmd/Ctrl+Shift+R) after branch/HMR changes. The user's own login is required to
  test authenticated flows — you cannot log in as them.
- **Driving a browser here (WSL2):** see memory `headless-browser-wsl2-workaround`
  — Playwright/agent-browser need `libasound.so.2` on `LD_LIBRARY_PATH` (already
  extracted at `…/scratchpad/libs/`).

## The model (read this first)

A "workflow" is UI-only sugar over two unchanged backend primitives:

- **recipe** = the steps (1..N nodes + optional edges). A 1-step recipe is valid.
- **automation** = the schedule/trigger. A scheduled workflow is an
  `automation{executionMode:"recipe", recipeId}` pointing at the recipe.

The list de-dups these into one row per workflow; the save/edit logic reconciles
them. The two mapping rules are pure + unit-tested — **reuse them, don't
reinvent**:

- `src/components/workflows/workflowRow.ts` (+ `.test.ts`) — list dedup.
- `src/components/workflows/workflowSavePlan.ts` (+ `.test.ts`) — decides
  create/update/delete of recipe & automation on save across every transition.

## Key files

- `src/components/workflows/WorkflowsSurface.tsx` — the tab surface: list,
  detail/run dispatch, create/edit routing, template gallery + editor mounting.
  Registered as the `workflows` Settings tab (see AGENTS.md "Adding a Settings
  tab" — 5 places; already wired).
- `src/components/workflows/WorkflowEditor.tsx` — **the single-page editor**
  (name, inline steps with AI-goal/Code toggle, "When it runs" schedule,
  create-from-prompt bar, and an **inline** advanced mode that embeds
  `RecipeForm`). This is the component to finish.
- `src/components/workflows/WorkflowTemplateGallery.tsx` — collapsed, per-category
  collapsible template list.
- `src/components/workflows/workflowTemplates.ts` — the single template registry
  (simple + graph templates aggregated).
- `src/components/recipes/RecipeForm.tsx` — the full graph editor (canvas,
  synthesis, autosave via `useFormDraft`, validation). Embedded inline by
  `WorkflowEditor` for advanced mode; also still reached via the surface's
  `redit=` route for graph edits (see open issue #2/#3).
- `src/components/recipes/RecipeCanvas.tsx` — the pure graph canvas.
- `src/components/automations/AutomationForm.tsx` — has a `workflow` prop path
  that is now **mostly dead** (see open issue #5).

## Open issues to finalize (priority order)

### 1. "One page, one route" — the core ask, not fully met

- **Create flow:** the inline advanced editor works, BUT it's the embedded
  `RecipeForm`, which is a _full form with its own save button + header_, stacked
  under `WorkflowEditor`'s own chrome. It reads as two forms bolted together.
  Make it feel like ONE editor: hide RecipeForm's redundant chrome (header,
  cancel, its own name field) when embedded (add an `embedded?: boolean` prop to
  `RecipeForm`), and let `WorkflowEditor` own the single Save button. Coordinate
  save: `WorkflowEditor` currently captures RecipeForm's created recipe id via
  `onDraftId` and wires the schedule in `onAdvancedCreated`.
- **Templates:** graph templates still open the surface's `redit=` **route**
  (`pickTemplate` in `WorkflowsSurface.tsx` → `recipeForm.openNew()`), i.e. a
  different route. Route them through `WorkflowEditor`'s inline advanced instead
  (seed `advSpec`), so ALL creation stays on the editor.
- **Edit flow:** editing an existing **graph** workflow still routes to the
  surface's `redit=` `RecipeForm` (a separate route). And editing an existing
  **linear** workflow → clicking "Advanced" currently RECREATES rather than
  updates (inline advanced was scoped to create only — `WorkflowEditor` doesn't
  pass the existing `Recipe` into the embedded `RecipeForm`). Fix: the inline
  advanced editor must accept the existing recipe (fetch it; `useRecipe(id)`) and
  update it, so edit→advanced updates in place. Then the surface's `redit=`/
  `aedit=` form routes can be deleted entirely (see #5).
- **Decision to make:** the cleanest end state is likely _"WorkflowEditor is the
  only editor; RecipeForm is embedded (never routed to)."_ Verify that's viable
  and, if so, delete the surface's `automationForm`/`recipeForm` `useDraftFormRoute`
  routes and their render branches.
- **Backend option (only if the above gets ugly):** the awkwardness comes from
  schedule living on `automation` and steps on `recipe`. If the user wants, add
  optional schedule columns to the recipe (cron/run_at/next_run) + a River sweep
  for scheduled recipes, collapsing to ONE primitive. This is a real backend
  change (migration + worker) — get explicit sign-off before doing it; the FE
  currently does NOT need it.

### 2. Autosave / "save progress" — requested, missing in the simple editor

`WorkflowEditor`'s simple step editor only persists on explicit "Create
workflow." The user explicitly asked it to save progress. Add draft autosave (the
embedded `RecipeForm` already uses `useFormDraft`; mirror that pattern —
debounced create/update of a **draft recipe**, surface the draft id, restore on
reopen, and surface `lastError` per the app's "silent autosave failure is
unacceptable" rule). Draft automations for the schedule can wait for explicit
save.

### 3. Run history access from the editor

`WorkflowEditor` has a "View runs" link (edit mode) that opens the detail view via
the surface. Confirm this reads well now that the row click opens the editor
(not the detail). Consider surfacing recent runs inline in the editor.

### 4. Prompt synthesis polish

`WorkflowEditor.generate()` calls `synthesizeRecipe`. Linear drafts fill the step
list; branchy drafts jump to inline advanced. Verify the branchy path seeds the
embedded `RecipeForm` correctly and that a failed/empty synthesis is handled.
There is also an automation-side `synthesizeAutomation`; you're standardizing on
recipe synthesis — fine, just don't reintroduce the automation one.

### 5. Dead code to remove (do this LAST, after #1 lands)

Once creation + editing both live on `WorkflowEditor`:

- The surface's `automationForm` route + its render branch, `handlePromote`,
  `openRecipeCanvas`, and the `AutomationForm` import in `WorkflowsSurface.tsx`.
- The `workflow`/`onPromoteToGraph`/`onEditSteps` prop path in
  `AutomationForm.tsx` (kept only for the now-unreachable workflow edit path).
- Do NOT remove `AutomationForm`/`RecipeForm` wholesale — the in-chat
  `AutomationApprovalCard`/`RecipeApprovalCard`/`RecipeRunProposalCard` still
  embed them. Only remove the Workflows-surface-specific dead paths.
- Grep for lingering user-visible "recipe"/"automation" strings on workflow
  surfaces and relabel to "workflow" (most were done; sweep again).

## Constraints / house rules (from CLAUDE.md / AGENTS.md)

- **SolidJS + Solid Query:** never read `query.data` while pending in a render
  scope (suspends → blanks the surface). Guard with `isSuccess`/`isPending`
  (NOT `isLoading`). No destructuring query results. Every top-level surface owns
  its `<Suspense>`. This is a hard regression surface — see AGENTS.md.
- **Design language (impeccable / PRODUCT.md):** warm paper, graphite ink, brass
  accent; product register; **lower cognitive load, don't overload**; no
  purple/blue AI-SaaS look, no gradient text, no side-stripe borders, no em
  dashes in copy. Theme-aware tokens only.
- **Verify before claiming done:** `bunx tsc --noEmit`, `bun run lint`,
  `bun run format`, `bunx vitest run src/components/workflows src/components/recipes`,
  and a clean browser build (no vite error overlay). Keep the pure helpers'
  tests green (`workflowRow.test.ts`, `workflowSavePlan.test.ts`).
- **Commit** with the `feat(workflows):` / `fix(workflows):` prefix. **Do not
  push** unless the user asks (branch is local-ahead by design).

## Testing reality

The save-plan and dedup logic are unit-tested, but the **end-to-end authenticated
flow has never run against the real backend.** The single highest-value check is
a logged-in pass on `?apiBase=staging-api-6`: create a 1-step scheduled workflow,
add a 2nd step, go advanced inline, save, edit it, drop the schedule, save. The
user must do the login; drive the rest via the browser (see WSL2 note).

## Suggested skills

- **`impeccable`** (esp. `impeccable shape` to plan the unified single-page
  layout, then `impeccable craft`/`distill`) — this is taste-heavy UI/UX
  consolidation; run its setup to load PRODUCT.md and the product register.
- **`solidjs-patterns`** — for the Solid Query/Suspense guard rules while editing
  these always-mounted surfaces.
- **`run`** — to launch/verify the app in the browser (pairs with the WSL2
  libasound workaround).
- **`diagnose`** — if the authenticated save/edit path throws (the recipe+
  automation reconciliation is the likely suspect).
- **`graphite`** / **`github`** — only if/when the user asks to push or open a PR.
