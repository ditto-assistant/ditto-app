---
name: Native app connections
mode: Operate
targets:
  - src/components/apps/AppCatalog.tsx
  - src/components/apps/NativeAppConnectionDialog.tsx
status: incumbent extension; finish review ship
---

# Native app connections

## Authority and scope

Use [PRODUCT.md](../../PRODUCT.md) for product truth and [DESIGN.md](../../DESIGN.md), including its current brand-kit supersession, for the existing visual system. This surface extends the canonical Apps directory and Settings drawer. It establishes no new palette, typography, tokens, navigation owner, or global design rules.

## Direction contract

THESIS: Manage Ditto-owned app accounts from the canonical Apps directory without a second integration destination.

OWN-WORLD: Retain the incumbent Operate system: neutral Settings surfaces, shared buttons and status pills, quiet separators, and semantic destructive feedback.

STORY: Identify the app and account, inspect connection status and default selection, then connect, choose a default, or disconnect deliberately.

FIRST VIEWPORT: Open the Settings top drawer above the directory. App identity precedes separated account rows; each row shows identity, status, and its actions. The full-width connect action follows the accounts.

FORM: Incumbent directory-to-drawer extension; no new visual-world exploration or seed applies.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Reusable surface behavior

- Use the catalog's shared Settings row and status vocabulary. Manage opens the selected app's account drawer.
- Give each account a primary alias or label, falling back to email and then app name. Show the email as secondary identity when it differs from the saved label. Show the selected default explicitly.
- Keep status with the account identity. Connected, pending authorization, and attention are distinct states; authorization in progress must not imply success.
- Place account actions below the identity and allow wrapping on narrow screens. Default and disconnect controls use the existing button primitives with a minimum height of 44 CSS pixels. Offer default selection only for an enabled app's connected, non-default account.
- Keep Disconnect available for cleanup, including when an integration is paused. Confirm the loss of access before requesting disconnection. Surface any provider-access warning and its validated provider-management link.
- Place the full-width Connect another account action after existing accounts; an empty app instead names the app in its connect action. Respect provider eligibility and pending mutations. A paused rollout remains cleanup-only, so its provider catalog must not advertise connect eligibility.
- If status cannot refresh, explain that failure and offer Try again; do not turn missing status into an empty-account claim. Closing on user changes prevents the prior account drawer from remaining open across identities.

## Finish record and evidence limits

The supplied finish-review disposition is **ship**, with no material fixes. The documenter inspected the two target components and the desktop (1280 × 900) and mobile (393 × 852) captures at `.impeccable/review/desktop.png` and `.impeccable/review/mobile.png`.

Those synthetic captures show the incumbent Settings shell and account drawer, two labeled accounts with email and connected status, a default-account marker, row actions, and the full-width add-account action. The mobile capture retains the same ordering and wraps the description. These are visual review fixtures; they do not prove OAuth, backend mutations, provider revocation, or authenticated production behavior. Minimum control heights and conditional states above are recorded from source, not inferred from pixels. The paused and unavailable-status states were inspected in source and are not depicted in these captures.

The existing global DESIGN.md remains the visual authority. This brief records only the reusable account-management pattern and the scoped finish result.

## OAuth completion without an opener

A provider that returns an opaque attempt receipt ID is monitored through its authenticated, current-user status endpoint. Only that attempt's connected receipt completes the pending action; popup messages only wake a status check, and an existing account never proves a reconnect. Canonical account/tool queries refresh after completion instead of being invalidated every polling tick. Completion and other native account mutations reuse the existing template cache-bypass refresh once, so template readiness does not re-read an old server catalog. Generic connectors without receipt support retain their existing validated callback refresh.

The initial Connect request is bounded to 30 seconds. Receipt monitoring waits for up to 120 seconds at a time, preserves the provider window on timeout, and offers **Check connection** to resume the same receipt without issuing another grant. Failed or expired attempts explain how to retry. Browser refusal to close or focus a popup does not change authenticated connection state. Owner changes and disposal abort requests and discard late responses. Expired sign-in pauses the check through the shared sign-in error action; a definitively missing receipt is forgotten so the person can explicitly start again. Legacy callback refresh remains usable after its bounded wait ends.

The synthetic production-simulator captures `completion-desktop.png` (1280 × 900) and `completion-mobile.png` (393 × 852) were produced on October 19, 2026 from branch `codex/native-oauth-completion`, based on `b6cf033c0b01a0fc1eb558a7f88e53a3e4059b24`, by `SIMULATOR_URL=http://127.0.0.1:3839/ bun scripts/tests/simulator-native-app-connections.ts`. They show the timed-out Check connection recovery state; the browser test then resumes and observes the connected account. The test also proves a real no-opener popup completes through its receipt and closes, without a callback message. These are synthetic browser fixtures, not provider OAuth or physical iOS/Android proof.

## Account editing permissions

An account's optional server-derived access appears under its identity as **Read only** or **Read and write access**. Missing metadata makes no editing claim. A valid read-only grant remains Connected during an upgrade or a denied attempt. Eligible accounts offer **Enable editing** through the shared confirmation drawer, naming the additional actions before provider authorization. The account and requested access are part of the attempt identity: **Check connection** resumes that exact upgrade, never another account's pending grant. Existing default selection does not change.

New connections request read and write access only when the selected provider advertises support. Older providers keep their existing connect behavior. A paused integration remains disconnect-only even if stale provider metadata still advertises Connect. Provider OAuth permissions are separate from public Ditto MCP scopes; the retired flat-app MCP scopes are not offered in public consent.

The synthetic captures `editing-desktop.png` (1280 × 900) and `editing-mobile.png` (393 × 852) were produced on October 19, 2026 from `codex/teamsnap-write-access`, based on `efc8d4f0ce4bfe8f28f85296beb180d617c3de73`, with `SIMULATOR_URL=http://127.0.0.1:3840/ bun scripts/tests/simulator-native-app-editing.ts`. They show one upgraded account retaining its default selection and a second account retaining read-only access. The browser scenarios also cover a failed upgrade, exact-target timeout recovery, paused cleanup, and unknown permissions. Browser controls are measured at the mobile viewport; physical device OAuth, provider scope expansion and real write actions are not covered by these fixtures.

## TeamSnap product identity

The working app uses the canonical backend name **TeamSnap Classic**, retaining app ID `teamsnap` and every provider/tool identifier. **TeamSnap ONE** is a separate discovery-only entry in Browse/search while the current user has an enabled Classic catalog entry. It states that a Ditto integration is unavailable and support is being confirmed. The entry has no action, account-management surface, provider, tools, entitlement, or participation in connection-status filters. It does not appear in Connected or Needs attention.

Both products use the unchanged official TeamSnap master icon with explicit adjacent version names. [Asset provenance](../../public/assets/integrations/README.md) links the official coach toolkit and brand guide; no ONE-specific logo or provider endorsement is invented. The known-identity local image avoids an external hotlink dependency without changing Ditto's own palette, typography or mark.

`teamsnap-versions-desktop.png` (1280 × 900) and `teamsnap-versions-mobile.png` (393 × 852), plus the refreshed editing pair, were captured on October 19, 2026 from `codex/teamsnap-write-access` based on `c408e47e9487ae24093125156743d41dbbb6cd32`. Run `SIMULATOR_URL=http://127.0.0.1:3840/ bun scripts/tests/simulator-teamsnap-versions.ts`. The probe waits for the debounced TeamSnap search results before capture, decodes the official image in both rows, verifies ONE has no action, opens Classic account management, checks mobile bounds, and proves absence when the Classic rollout is not enabled. These synthetic discovery fixtures do not establish TeamSnap ONE API support, real provider authorization, or production activation.

## Initial connection permission choice

For providers advertising `read_write`, catalog **Connect** opens this existing account drawer. **Write access** starts checked; unchecking explicitly requests `read`. The drawer's single **Connect** action opens one provider authorization without an additional editing confirmation. Existing read-only accounts retain their optional, targeted **Enable editing** flow. Legacy providers do not infer supported scopes.

Keep the choice keyed to the authenticated owner, app and provider across metadata refreshes, denied authorization and explicit retries. Disable it during an active authorization or a resumable attempt for that same app so the visible permission matches the submitted intent. A paused attempt for another app does not lock this app’s choice. The helper copy states that Ditto tool approval settings still apply; it does not guarantee manual approval for every tool or provider acceptance of every edit.

Finish review: incumbent Operate extension, ready for source review. No new palette, typography, routing or global design rule. Initial-write/read desktop captures (1280 × 900) and mobile captures (393 × 852) in `.impeccable/review/initial-access-*.png` were rendered October 20, 2026 from `codex/teamsnap-initial-write-access`, based on main `4fdf276159ef6cad5de08285945d3169b45022e0`. Reproduce with `SIMULATOR_URL=<owned simulator> bun scripts/tests/simulator-native-app-initial-access.ts`. The synthetic fixture proves one initial provider flow for each choice, no second app confirmation, canonical server access, mobile bounds and a denied read-only retry. It does not prove real TeamSnap OAuth, physical-device OAuth or successful real API edits. The manual design detector reported no findings on the two changed UI components.
