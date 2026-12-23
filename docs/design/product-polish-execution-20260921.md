# Product UI execution — September 21, 2026

## Scope

This pass implements the product-wide navigation, directory, configuration, and transcript work. The latest user instruction explicitly excludes composer changes. The starting worktree already contained substantial work; this report describes the additional pass, not every line in the branch diff.

Working tree: `.worktrees/ditto-v2-chat-workbench-recovered-20260920`.
Branch: `codex/v2-chat-workbench-recovered-20260920`.
Actual app: `http://localhost:3000`, launched through `just start`.

## Implemented

| Area                    | Result                                                                                                                                                                                                                                                                                                    |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Navigation              | Primary destinations appear above mobile chat history. Settings sits beside Account. Native links preserve graph context and normal browser link behavior; ordinary navigation retains the existing leave guard. Desktop contextual navigation no longer repeats its heading.                             |
| Page hierarchy          | Compact left-aligned page headings, consistent content gutters, and one visible title owned by Agents and Connections. Existing theme and text-scale preferences remain in use.                                                                                                                           |
| Agents                  | Your Dittos and connected agents are grouped separately. Open chat and Configure are explicit actions. Sort uses the accessible menu primitive. Generic Ditto identity uses the app mark, while connection logos and custom avatars remain.                                                               |
| Files                   | Search remains available on mobile. Category navigation has a named Back action. The mobile folder carousel is preserved, including swipe, keyboard rotation, thumbnails, and selection. Deep links and Back/Forward center the selected folder. Tasks remain in Folders.                                 |
| Friends                 | Add friend is labeled and the page description states its purpose.                                                                                                                                                                                                                                        |
| Connections             | Rows distinguish connection status from the action to manage or connect. Account identity appears when supplied by the service. Search and category filtering receive full-width controls on phones.                                                                                                      |
| Models                  | Current model setup is separated from the catalog. On phones, current selection stays visible and Fusion/routing expand through Model options. Filters have bounded space and preserve a usable results list. Provider logos, model details, favorites, routing, and Fusion remain available.             |
| Workflows               | Divided rows present purpose, goal, real last-run state, Configure, and Run now. Long names wrap. Mobile actions retain adequate targets.                                                                                                                                                                 |
| Appearance              | Removed the oversized introductory slogan. The theme preview is a disclosure; Custom instructions follows appearance/accessibility controls. Collapsed content stays mounted and existing preference behavior is retained.                                                                                |
| Notifications           | The attached header drawer takes focus on open and restores it to the bell on close. Escape handling respects consumed events.                                                                                                                                                                            |
| Transcript and failures | Text respects the user's size setting. Unnecessary row spacing is reduced. Missing saved replies say “No reply was saved.” Generation errors say “Response failed”; rejected provider credentials have a specific recovery action. Raw credential error payloads are not displayed as conversation prose. |

## Preserved boundaries

- `SendMessage.tsx`, `V2ConnectorChatSurface.tsx`, and `V2ConnectorChat.css` match their hashes at the start of this pass. Existing branch changes to the composer predate this work.
- No new component library, preview route, or mock conversation replaces the product.
- No model selections, credentials, billing behavior, external messages, or user data were changed during live checks.
- Query ownership, stable message identity, and surface Suspense boundaries were preserved.
- Pulse visual overlays were turned off for the active browser sessions through its runtime controls, without disabling Pulse in source.

## Verification

Evidence is in `/private/tmp/ditto-product-redesign-20260920/`.

- Typecheck and production build passed. Lint reported no errors and five pre-existing import-order warnings.
- Full unit run: 7,827 passed, six skipped, four timed out under concurrent load. The four affected files then passed 41/41 at the same timeout. This is not described as a clean uninterrupted full-suite run.
- Narrow navigation browser checks passed at 320px light, 390px dark, and tablet dark, including draft/focus preservation and reachable navigation.
- Stability checks cover nested model scroll, workflows, cold settings, and persisted reload. A real 320px Models height regression was corrected; both Models checks passed on rerun, retaining 180px of visible results with filters open.
- Real authenticated app inspection covered desktop and mobile navigation, Agents, Connections, Models, Appearance, the actual saved conversation, and notification focus restoration.
- Scroll/navigation regression results: 167 passing cases and 49 viewport-specific skips across the full run and targeted reruns; zero remaining failed cases. The full run was not uninterrupted green. Initial failures included outdated button selectors after navigation became links, a restored contact-detail state requiring Back before Archive, and interruptions while source was changing. The two final tablet checks passed in isolation. See `scroll-final-summary.json` for the contributing logs.
- Navigation walked 13 destinations at each viewport with zero `#main-content` removals. Desktop surface return preserved scroll exactly at 364px; streaming return preserved 655px.
- The final Connections controls check passed 28 tests; browser measurement confirmed a 48px filter height and the shared raised-surface color. The final production build passed after this adjustment.

## Remaining limits

- Real provider execution is still blocked by the previously observed OpenRouter 401 credential rejection. A successful transport connection is not a successful AI reply.
- Saved history and failed-prompt queue records do not expose a verified shared turn identifier. Potential duplicate failure presentations were not suppressed through text matching or guesses.
- The subsequent refinement pass combined Details and message actions through an explicit renderer footer slot, retaining actions when Android blocks explicit content.
- This is a broad implemented pass with browser evidence, not a claim that every product state is polished or that the branch has been merged or deployed.
