# Theme visibility audit — September 14, 2026

The audit checks the running V2 UI and repairs theme-specific visibility problems while preserving the supplied brand palettes, wavegrid treatment, and mobile sidebar geometry.

## Coverage

All 17 appearance options are exercised as 19 cases: System follows both light and dark device settings, and Custom uses a readable light palette and a readable dark palette. The ten named brand variants, Light, Dark, Sepia, High contrast, and Midnight are included.

The browser matrix uses isolated simulator sessions at 1440×1000 and 390×844. It selects themes through Preferences and covers populated screens, selected states, and overlays: Preferences, Account, Models, MCP, Apps, Chats, a conversation, actionable notifications, Files folders and filters, Social and a friend profile, Tasks, Temporary, Create, search and empty search results, and the sidebar menu. Numeric checks include visible text, enabled control icons, theme-role propagation, and document overflow. Gradient/image backgrounds are flagged for visual review rather than assigned a misleading flat-color contrast result.

The actual app at `http://localhost:3000` was also inspected: Tide light Social and sidebar, High contrast Preferences and Files with its filter menu open, Midnight mobile Social and sidebar, and Vermilion dark Social. The user's Vermilion dark preference and original 453×911 viewport were restored.

## Repaired problems

| Problem                                                                                                       | Change                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| High contrast and Midnight root colors were replaced by generic V2 colors.                                    | Propagate each preset's resolved roles into the shell, cards, controls, chat surfaces, and portals without creating CSS variable cycles.                      |
| Custom dark palettes left some fields, popovers, syntax, and status labels using light-theme colors.          | Preserve independent custom background/card roles and derive the missing foreground, input, menu, and status aliases from the chosen palette.                 |
| Standard and Custom theme thumbnails did not accurately reflect their palettes.                               | Apply Carbon roles to Light/Dark/System previews and retain saved Custom preview colors even when another theme is active.                                    |
| Sent friend-request labels faded with disabled buttons.                                                       | Keep this persistent status opaque and use the adaptive positive color.                                                                                       |
| MCP setup syntax was pale on light surfaces; Code Mode documentation syntax assumed a light background.       | Use readable light/dark syntax and existing editor roles, with chosen text colors for Custom palettes.                                                        |
| Success, warning, and stop-button roles used mismatched foregrounds.                                          | Define semantic text/fill pairs and use their corresponding label colors.                                                                                     |
| Notification primary labels and secondary borders referenced undefined colors.                                | Use the current action/action-label and line roles.                                                                                                           |
| Empty folder labels fell back to translucent white; a contacts hover style referenced undefined colors.       | Use the actual muted, raised, and ink roles.                                                                                                                  |
| Search placeholders faded an already-muted foreground.                                                        | Remove the extra opacity reduction.                                                                                                                           |
| Model favorites, provider glyphs, cost labels, and selected-row details lost contrast in particular palettes. | Pair fixed provider tiles with black or white glyphs; use theme foreground for neutral tiles and selected text; use adaptive warning/danger roles for status. |
| Recommended and High cost badges reduced a mobile model name to zero width.                                   | Give the name a full first line on mobile and wrap badges below it; retain the compact desktop row. The measured name width at 390px is now 164px.            |
| Task badges, error details, and the activity log assumed one background mode.                                 | Use semantic status colors and matching theme surfaces and text, including timestamps and secondary log content.                                              |
| Vermilion dark selected controls looked brown.                                                                | Following the user's correction, use the existing cool slate rule color for selected controls and keep bright labels; coral remains the header/action color.  |

## Validation and limits

The first browser pass captured **722 states** (19 appearance cases × 19 states × two viewports). Confirmed issues were repaired, then **266 affected states** were repeated across the theme matrix: **6,289 visible-text checks, zero text, enabled-icon, or theme-role failures**. The captures also showed no document-width overflow. First-pass evidence is retained separately from the recheck.

Visual review supplements the numeric scan, especially when a transparent menu backdrop intercepts hit testing. That review caught the active Vermilion notification bell retaining dark header ink on the new slate selection; its selected foreground now uses the light selected-control role. The attached memory drawer also uses the updated slate selection.

Additional rendered-component checks measured code syntax, persistent status labels, semantic controls, and fixed-color provider tiles across all 19 cases. After repair: MCP syntax has a minimum of 4.94:1, Code Mode syntax 4.83:1, Sent status 6.28:1, model cost labels 5.37:1, and provider glyphs 4.85:1. Notification primary hover remains at least 5.20:1 despite its existing opacity treatment. Favorite-star icons meet the 3:1 icon threshold (minimum 3.81:1).

Task details, shared badges, and actual activity-log components were checked across all 19 cases on card, raised, and selected backgrounds: **3,762 measurements, zero failures, minimum 5.01:1**. The log's DOM identity remained stable.

- Production build and TypeScript check pass.
- Focused suites pass: 97 appearance/shell/Friends/waitlist tests, 26 code-related tests, and 15 search/Models/Tasks tests.
- Eight applicable sidebar, Files-filter, and return-scroll scenario executions pass across mobile, tablet, and desktop. One desktop execution is intentionally skipped because it exercises the mobile sidebar. An initial desktop filter check was interrupted during live source reloads; the exact unchanged scenario passed after edits settled.
- Changed-file formatting and `git diff --check` pass. Full lint has zero errors and two existing import-order warnings in untouched files.

Reproduce the browser audit with `bun scripts/tests/brand-theme-visibility-audit.mjs` against the local simulator. `SIMULATOR_URL` selects the server and `BRAND_AUDIT_OUTPUT` selects the report/screenshot directory. Rendered-component measurements and screenshots were local audit artifacts and are not bundled in this PR.

This is a scoped product audit, not a claim that every possible custom palette or remote content combination is accessible. Arbitrary user-selected foreground/background pairs can still conflict.

The normal app currently reports backend loading failures for Friends and some other content. The actual empty/error rendering was checked there; populated-content and action-state coverage uses simulator fixtures. Backend availability and native device rendering are separate from this theme repair.
