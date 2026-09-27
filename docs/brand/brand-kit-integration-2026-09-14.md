# Brand-kit integration — September 14, 2026

Source: [ditto-assistant/brand-kit](https://github.com/ditto-assistant/brand-kit/tree/a22d0d4ba1cd3e06836be4a720fd71e2f8953db9),
commit `a22d0d4ba1cd3e06836be4a720fd71e2f8953db9`, including merged
[Wordmark text-style PR #2](https://github.com/ditto-assistant/brand-kit/pull/2).
This is a pinned integration, not a claim of a newly tagged upstream release.

## Asset roles

| Kit material                    | Product use                                                                                                                                                                         |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sculptural D app mark           | `V2AppMark`: desktop rail, mobile sidebar, app identity dialogs, About, generic A2UI Ditto icons; `DITTO_APP_ICON`: connection and restricted-region screens                        |
| D app-icon master               | `scripts/generate-icons.ts`: favicons, Apple touch, PWA any/maskable icons, iOS/Android launchers, native/PWA startup artwork and sharing card                                      |
| Live Mode face                  | `DittoGlyph` and `DITTO_AVATAR`: assistant chat/contact identity and genuine assistant avatars; live face animation remains in Live Mode                                            |
| Hybrid DITTO wordmark           | `DittoLogo` / `V2Wordmark`: sign-in, waitlist, and generated brand banners; no extra D or face paired alongside it                                                                  |
| Ditto Brand Local               | 400 body, 600 controls/emphasis, 800 headings; `ss20` only for deliberate DITTO wordmark text. Exact SVG outlines stay visible until the matching font loads, and remain on failure |
| Five light/dark palettes        | All 170 kit roles in `brand-kit-themes.css`, persisted settings, API schemas, prepaint attributes, themed UI, and matching brand artwork                                            |
| Wavegrid engine and ten posters | Existing mobile sidebar, waitlist, and A2UI BrandWave surfaces; eight-second loop, offscreen pause, reduced-motion/static posters                                                   |
| Print fonts and licenses        | Reproducible sharing artwork; all supplied OFL notices retained                                                                                                                     |

The mobile sidebar remains **D + Chats**. Chats is the destination title, not a
wordmark. User avatars, company logos, provider/service icons, and photographs
retain their own identities. Downloads and reference sheets in the kit are
design documentation, not additional UI decorations.

The older colon-eye wordmark and face-as-app-icon sources are no longer used by
these production identity paths. Compatibility icon URLs now serve D artwork so
older manifests cannot restore the avatar. Unused historical animation exports
are not new product identity sources.

## Palette and typography behavior

The user's September 14 Vermilion dark reference uses coral header chrome and
actions on blue-black surfaces. Its app material assignments now use the same
kit roles in that arrangement: coral header/D accents, contrasting dark header
labels, dark inline menus, and an animated wave behind desktop and mobile main
surfaces. The other nine palette/mode combinations retain their previous
assignments. Source kit values remain unchanged.

Carbon, Parchment, Signal, Vermilion, and Tide each expose light and dark modes.
Use canvas/ink, surface/ink, action/action-ink, paper/paper-ink, and
island/island-ink together. Keep user-selected custom and accessibility palettes.
System resolves to Carbon in the device's mode; fixed selections stay fixed.

The local web font retains the Display 3.1 ordinary-text outlines and adds the
merged optional Wordmark feature. Never enable `ss20` globally or on ordinary
text spelling “Ditto.” Interface and chat text follow the app's existing
normalized typography settings; authored emphasis and monospace code retain
their semantic styling.

## Provenance and regeneration

`public/assets/brand-kit/provenance.json` records the upstream path and SHA-256
for all 34 copied assets, plus the source engine hash. Every copied asset was
verified byte-for-byte against the pinned upstream checkout. The engine retains
the source geometry and loop with module exports for the Solid renderer.
The vendored font verification JSON is excluded from automatic formatting so
its recorded upstream hash remains reproducible.
Upstream license text is also retained verbatim, including the single trailing
space in `fonts/Lexend-OFL.txt`; application-code whitespace checks exclude
that vendored file.

Run `bun run generate:icons` to regenerate icons and startup artwork, or
`bun run generate:icons --skip-index` while editing HTML independently. Two
successive generation runs produced identical hashes for all 113 PNG outputs.
The PWA maskable D fits the mask safe area, and all six manifest targets exist.

## Validation and boundaries

- Actual `just start` app at `http://localhost:3000`: desktop and mobile theme
  selection verified for all ten palette/mode combinations; no page-level
  horizontal overflow. D mark, assistant face, kit typography, and moving
  sidebar wavegrid inspected in the browser.
- Tests cover exact wordmark fallback geometry and font success/failure,
  app/assistant identity separation, waitlist actions, palettes and preference
  round-trips, prepaint/runtime consistency, wave geometry, generated artwork,
  and A2UI catalog/rendering contracts.
- Final changed-file suite: 149 tests passed. The separate A2UI catalog/quality
  suite also passed. Wordmark screenshots and native-pixel checks confirmed
  identical ink bounds for loaded text, blocked-font fallback, and canonical
  SVG: x4–3072 and y4–727 within 3077×732, with no clipping.
- Simulator scroll regression: nine executed checks, three expected viewport
  skips, zero failures. Desktop/mobile/tablet kept reading position and message
  anchors when returning to chat, including during streaming; mobile/tablet
  drawer identity/focus and the desktop breakpoint passed.
- Typecheck, scoped lint, formatting, and production/PWA build passed. Native
  assets were generated and inspected, not installed on a
  physical iOS/Android device in this pass.
- The normal staging-backed app already showed conversation/contact fetch
  failures before the integration. Those backend failures limit content QA;
  they do not prevent the local brand surfaces from rendering.

This document records app integration and validation. Deployment and publication
to the brand-kit repository are outside this change.
