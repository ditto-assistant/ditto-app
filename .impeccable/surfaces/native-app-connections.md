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
