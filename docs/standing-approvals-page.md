# Settings: Approvals page (`StandingApprovalsTabContent`)

Settings > Privacy & security > Approvals lets a user review and immediately
revoke active standing ("Always approve") grants.

## Feature flag

- Key: `approvals_page_redesign` (`FLAG_APPROVALS_PAGE_REDESIGN` in
  `src/api/features.ts`)
- Default: **OFF** globally, fails closed while flags are unresolved; enabled by
  migration override for the Omniaura company workspace and verified
  `@omniaura.ai` accounts for internal testing.
- When **OFF**, `StandingApprovalsTabContent` renders the existing flat list of
  standing grants.
- When **ON**, `StandingApprovalsTabContent` renders the redesigned grouped
  layout and explicit per-tool consolidation flow.

## Layout and behavior (mobile-first, then desktop)

1. **Grouped by tool**: Grants are grouped by normalized `actionKey` (and
   workspace scope when grants exist across distinct Space graphs) via
   `groupStandingApprovalsByTool` in `src/api/standingApprovals.ts`. Each group
   displays the tool name, optional app badge, grant count, a collapsible list
   of entries (`aria-expanded`, `aria-controls`), and an explicit **Consolidate**
   action when eligible. Multi-entry groups start collapsed so narrow phone
   screens stay scannable; single-entry groups start expanded for one-tap
   inspection and revocation.
2. **Explicit scope labels on every entry**: `standingGrantScopeLabel` maps
   each grant to a plain scope badge (`Per conversation`, `Per workflow`,
   `Account-wide`, `Agent category`, `Per project`, `Per channel`,
   `Per recipient`, etc.) so users can distinguish narrow per-target grants from
   account-wide tool grants at a glance.
3. **Explicit user-confirmed consolidation**:
   - Consolidation never runs automatically and never widens a grant without a
     confirmation dialog.
   - Tapping **Consolidate** opens a confirmation dialog displaying the exact
     consolidated statement (for T3 Thread Send:
     `Any use of T3 Thread Send is always allowed.`), the tool name, the scope
     (`All threads in this environment` for T3 thread tools, `All workflows` for
     workflow controls, `All feedback categories` for feedback submission, or
     `All targets`), the created date, and how many existing grants will be
     replaced.
   - Confirming submits `POST /api/v5/tool-approvals/standing/consolidate` with
     `{ actionKey, grantIds, confirmed: true }`, merging only the grants from
     that single tool group.
   - If the request fails, an error alert is shown and all existing per-thread
     grants remain intact in the UI and query cache.
   - Destructive tools, outbound messaging tools to external people or public
     channels (such as Telegram, Gmail, Slack, Discord, and X), non-T3 user MCP
     tools, and agent-scoped category grants are not eligible for account-wide
     consolidation and keep per-entry management only. Eligibility honors the
     server-computed `consolidatable` flag from `GET /api/v5/tool-approvals/standing`
     with a matching client-side mirror fallback.
4. **Immediate per-entry revocation**: Every entry (narrow or consolidated) keeps
   its own **Revoke** button backed by
   `DELETE /api/v5/tool-approvals/standing/{grant_id}`. Revoking a consolidated
   grant takes effect immediately and returns that tool to approval-required.

## Files

- `src/api/features.ts` (`FLAG_APPROVALS_PAGE_REDESIGN`)
- `src/api/standingApprovals.ts` (`consolidateStandingApprovals`,
  `standingGrantScopeLabel`, `groupStandingApprovalsByTool`,
  `canConsolidateStandingTool`, `consolidatedScopePreview`)
- `src/components/modals/Settings/StandingApprovalsTabContent.tsx`
- `src/components/modals/Settings/StandingApprovalsTabContent.test.tsx`
