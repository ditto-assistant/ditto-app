# Ditto V2 production UI migration matrix

Status: local frontend integration plan for `codex/unstyled-functional-harness`.

This branch changes the presentation and interaction shell only. Existing APIs,
backend schemas, access-control semantics, Firebase initialization, Solid Query
cache, conversation controller, and Capacitor integrations remain authoritative.
Prototype data and simulated successes are never production adapters.

## Current local V2 slice

The local `?shell=v2` surface now renders the live review language directly:

- monochrome shell tokens, custom Ditto glyphs, compact activity island, one
  contextual sidebar, and the Chats/Friends/Files/Search mobile navigation;
- the production chat feed and composer restyled in place, including the
  supported camera/file/voice/task/model action sheet;
- real friends, requests, user search, artifacts, artifact creation/upload,
  artifact editing/sharing, unified thread/people/file search, account data,
  graph/company workspaces, sessions, and running-agent-job state;
- V2-owned loading, empty, error, menu, profile-owner-preview, and account
  presentation states without prototype counts or fake completion data.

The activity island is a software status surface. Runtime classification comes
from the existing Capacitor platform adapter (`native-ios`, `native-android`,
PWA, or web); the web layer never claims or draws a physical camera/sensor
cutout. Native runtimes use real safe-area insets, and model-specific hardware
integration stays disabled until a native capability can verify it.

The carrier/OTP flow, Contacts/Calendar/Notifications permission adapters,
private invite links, visitor-facing public profile routes, provider import,
scanner integration, and a durable deferred-decision queue remain deliberately
absent. They require real capability seams and are not replaced with UI-only
success states. Existing settings panels reached from the V2 Account surface
remain the real production panels until their individual V2 presentations are
migrated.

## Source precedence and resolved contradictions

1. `v2-onboarding-flow.md` is authoritative when the July artifacts disagree.
2. The 24 review screens are trace states within deeper product modules, not 24
   independent routes or stores.
3. Mobile destinations are Chats, Friends, Files, and Search. Account and
   Settings live behind the avatar; Search replaces the older Settings dock.
4. The launch control is the real composer. Its first prompt must survive the
   onboarding sequence and return to that same production composer.
5. Onboarding is value-before-permission. Denial never blocks core chat/files.
6. The active chat has no decorative second header. Only a real activity may
   occupy the compact island/capsule.
7. Life/Work and workspace choices are projections of real personal graphs and
   companies. Prototype names, counts, files, people, activity, and storage
   quotas are not copied.
8. The current monochrome direction overrides the older warm/brass and colorful
   glass explorations.
9. Native subscription management keeps the existing external-browser handoff.
10. Phone carrier verification, Contacts, Calendar, Notifications, public
    profiles, and a durable decision queue have no complete production frontend
    integration today. Their UI remains omitted or explicitly unavailable until
    a real capability exists.

## Screen-to-production map

| #   | Approved screen/state     | Classification                     | Existing production ownership to preserve or adapt                            | API/native dependency and honest gap                                                                           | Focused verification                                          |
| --- | ------------------------- | ---------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| 01  | Launch + first prompt     | Wrap/restyle                       | `App.tsx`, auth readiness, `ComposeContext`, `SendMessage.tsx`                | Persist the typed prompt locally through auth/onboarding; do not create a second message pipeline              | Auth-ready render, reduced motion, composer identity/focus    |
| 02  | Account source            | Wrap/restyle                       | `Login.tsx`, Firebase providers, native auth paths                            | Apple, Google, GitHub, Twitter, and email stay real; phone is unavailable until implemented                    | Existing login tests plus provider error states               |
| 03  | Carrier verification      | Genuinely new, deferred            | No production component                                                       | Requires carrier classification, OTP, expiry, throttling, and abuse controls; no UI-only substitute            | Contract tests once a real capability exists                  |
| 04  | Identity preview          | Wrap/adapt                         | profile APIs, `FreeUsernamePrompt.tsx`, auth avatar/name                      | Keep handle availability and persistence truthful; no hard-coded identity                                      | Profile and handle tests, empty/error/loading                 |
| 05  | Privacy interstitial      | Wrap/restyle                       | `OnboardingConsentDialog.tsx`, TOS and AI consent hooks                       | Add only approved explanation/timing around existing consent writes                                            | Consent tests, keyboard/focus, timer cleanup                  |
| 06  | Proactive primer          | Genuinely new, deferred            | Agent jobs can provide examples                                               | Notification capability/preference is absent; never fabricate a completed job                                  | Preference/capability tests when available                    |
| 07  | First-value selection     | Genuinely new frontend state       | Onboarding flow module and real destination registry                          | Persist People/Files/Meetings/Actions locally until a supported preference contract exists                     | Branch mapping, reload/resume, analytics                      |
| 08  | Contextual permission     | New presentation adapter           | Existing camera/microphone/native-settings utilities                          | Contacts, Calendar, and Notifications are absent; invoke only supported platform prompts after explanation     | Denial/retry/settings recovery; web/native adapters           |
| 09  | Decision tutorial         | Wrap + new UI                      | Chat cards, approval actions, conversation identity                           | Durable What’s Next/defer queue is absent; tutorial may explain but cannot fake saved work                     | Swipe/button/keyboard parity; haptics; persistence            |
| 10  | Home shell                | Replace presentation               | `FullApp.tsx`, `HomeScreen.tsx`, active graph/company hooks, threads          | One typed shell adapter; real graph aliases and `kg_id`; legacy fallback local only                            | Route restore, workspace switching, one sidebar, no remount   |
| 11  | Chat thread               | Preserve/wrap                      | `ChatFeed.tsx`, `SendMessage.tsx`, conversation/history/live-mode controllers | No transport or state-management rewrite                                                                       | Existing chat tests and simulator scroll/focus suite          |
| 12  | Plus sheet                | Restyle/adapt                      | SendMessage attachment, camera, voice, model/tool controls                    | Show only supported actions and their real permission/connection state                                         | Attachment/model/voice tests; origin return                   |
| 13  | Friends Contacts/Explore  | Wrap/restyle, then extend          | `FriendsTabContent.tsx`, `useFriends.ts`, friends API                         | Contacts list, Explore provenance, and presence are incomplete; current friends/search/request flows stay real | Friends hook/component tests; query error/empty states        |
| 14  | Friend profile            | Genuinely new, deferred            | Friend identity fields can seed a future surface                              | Requires visibility, block/report, mutual context, messaging eligibility, public content rules                 | Permissions matrix before implementation                      |
| 15  | Private invite            | Wrap + new, deferred               | Current username/email friend request flow                                    | Tokenized private links, expiry, attribution, and contacts discovery are absent                                | Invite lifecycle and revocation tests when available          |
| 16  | Files                     | Wrap/restyle, then extend          | `ArtifactsWorkspace`, Hippius storage hooks, files surface state              | Personal/generated/uploaded are real today; Shared-with-me/Shared require truthful ownership/grant data        | Artifact and storage tests; surface Suspense containment      |
| 17  | File create/upload/import | Wrap/restyle                       | Artifact create/upload/DOCX/camera flows                                      | Scanner and connected-provider import appear only when a real adapter exists                                   | File constraints, progress, cancel/failure, permission denial |
| 18  | Editor                    | Preserve/wrap                      | Artifact editor, proposals, history, previews                                 | Keep manual/agentic edits reversible and version state real                                                    | Existing editor tests; keyboard/save/error behavior           |
| 19  | Sharing/company access    | Wrap/extend                        | artifact visibility, friends/groups, graph/company ACL hooks                  | Role inheritance and company access remain backend-authoritative; no optimistic fake grants                    | ACL/role tests, revoke/error/background-refetch states        |
| 20  | Universal search          | Wrap/extend                        | `QuickSearch.tsx`, unified memory search, threads, settings, capabilities     | Current search covers threads/settings/features/subjects/memories; People/Files await real indexed sources     | Search routing, keyboard, no-match, focus restoration         |
| 21  | Account control           | Wrap/restructure                   | Settings Account/Usage/Storage/Connections, auth sign-out                     | Plan/storage values render only from real queries; native billing remains external                             | Settings tests, query guards, billing platform behavior       |
| 22  | Public profile            | Genuinely new, deferred            | Existing private profile fields only                                          | Requires public routes, visibility rules, moderation, indexing, and content/company permissions                | Owner/visitor permission matrix before UI                     |
| 23  | Voice/activity island     | Wrap + new projection              | `LiveModeContext`, agent jobs, native camera/audio/haptics                    | Render only a current real activity and one relevant action; no timer-driven fake job                          | Stream cleanup, interruption, safe area, reduced motion       |
| 24  | Returning staged work     | Genuinely new projection, deferred | Session/workspace restore and real agent jobs                                 | Durable decision queue, deferral, expiry, and notification sync are incomplete                                 | Reload/deep-link/defer tests once the queue is real           |

## Incremental frontend slices

1. **Shell/workspaces/navigation:** typed destination registry; one V2 shell
   adapter; real personal/company workspace strip; mobile dock; contextual
   sidebar; existing shell reachable via a local-only fallback.
2. **Chats/composer/decisions:** retain `ChatFeed`/`SendMessage` DOM ownership and
   streaming/scroll behavior; restyle their exterior; add real decision-card
   presentation only where an existing action contract exists.
3. **Friends:** promote current real friend/search/request UI to a first-class
   surface, then add missing profile/invite capabilities only with real sources.
4. **Files:** adapt the current Artifacts surface, filters, creation, editor, and
   sharing without changing storage or access semantics.
5. **Search:** present current unified search as a destination; add people/files
   only when the existing real sources can be safely composed.
6. **Account/onboarding/island:** restructure current Settings and consent UI,
   then add capability-gated permissions and real activity projection.

## Shell deletion test

The temporary legacy adapter may be removed when every destination has route,
loading, empty, error, populated, keyboard, mobile, desktop, and simulator
coverage; `#main-content` never remounts during ordinary navigation; workspace
switching retains graph semantics; and no production behavior remains owned by
legacy-only navigation markup.
