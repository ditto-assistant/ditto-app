# Memory Passport: PR scope-split recommendation (ditto-app)

`feat/memory-passport` currently contains ~134 changed files and ~106k+ added
lines, most of which are not directly part of the passport feature. Split into
the PRs below before requesting review so each PR is independently reviewable.

## Stay on `feat/memory-passport`

Only these changes belong to the passport feature:

- `src/api/passport.ts`
- `src/components/modals/Settings/PassportTabContent.tsx`
- `src/components/modals/Settings/passport/vendorDetails.ts`
- `src/components/modals/Settings/passport/formatters.ts`
- `src/lib/fetchDittoAPI.ts` — only the `export` of `parseDittoErrorResponse`
- `src/components/modals/Settings/settingsNav.tsx` — only the **addition** of
  the Passport nav entry; revert the removal of the Agents entry on this branch.
- `src/components/modals/Settings/Settings.tsx` — only the Passport tab wiring;
  revert deletions of other tabs/dialogs not related to passport.

Everything else listed below should be split out.

## PR 2: Terms of service / age-acknowledgement revert

Files to move into a dedicated `revert/tos-2.0-age-18` PR:

- `src/components/ui/TermsOfServiceDialog.tsx`
- `src/hooks/useTOSCheck.tsx`
- `src/hooks/useTermsOfService.ts`
- `src/hooks/useTermsOfService.test.ts`

Backend counterpart:

- `pkg/database/migrations/20260517120000_terms_of_service_2_0_age_18.sql` (deletion)
- `pkg/database/postgres/app_queries.sql` (removal of
  `AcceptLatestTermsOfServiceWithAgeAcknowledgement`)
- `pkg/database/migrations/terms_of_service_2_0_pg_test.go` (deletion)

Why: legal/product change with its own review trail. Should not ride on the
passport branch.

## PR 3: Agents settings tab removal

- Remove of `AgentIntegrationsTabContent` (deleted in this branch).
- Related navigation entries in `settingsNav.tsx`.

Why: removing user-facing UI deserves its own PR (and probably a feature flag).

## PR 4: Hermes / OpenClaw connect rewrite

- `src/screens/HermesConnect.tsx`
- `src/screens/OpenClawConnect.tsx`
- `src/screens/connect/ConnectShell.tsx` (-173 line rewrite)

Why: unrelated to passport, large surface, deserves its own reviewers.

## PR 5: Logout / localStorage preservation behavior change

Locate the small change inside `useAuth.tsx` (-21 lines) that affects what
survives logout. Behavior change merits its own PR with explicit description
of what is preserved and why (so it shows up cleanly in `git blame`).

## PR 6: Test deletions audit

Many test files were deleted on this branch:

- `src/components/threads/MenuPanelContent.test.tsx`
- `src/hooks/useAuth.test.tsx`
- `src/hooks/useModelPreferences.test.ts`
- `src/hooks/useTermsOfService.test.ts`
- `src/lib/apiBase.test.ts`
- `src/lib/chat-scroll.test.ts`

Restore in a separate "test maintenance" PR or document the reason for each
deletion in commit messages — bulk test removals on a feature branch are an
anti-pattern.

## PR 7 (backend): unrelated dittobox script changes

In `backend/`, the following scripts were modified for reasons unrelated to
passport — they should ride on an ops/scripts PR:

- `scripts/dittobox/bootstrap.sh`
- `scripts/dittobox/run-staging-syncs.sh`
- `scripts/dittobox/seed-db.sh`
- `scripts/dittobox/setup-postgres.sh`

## Execution plan

For each PR above:

1. `git checkout -b <pr-branch> origin/main`
2. `git checkout feat/memory-passport -- <files>` (or `git cherry-pick` the
   relevant commits if they were committed atomically).
3. Open the PR with a short rationale and link back to this memo.
4. Once split PRs land, rebase `feat/memory-passport` onto main so the diff
   shrinks to passport-only files.

Do not perform the splits as a destructive force-push on the live branch
without confirmation from the branch owner — there may be reviewers already
looking at the current state.
