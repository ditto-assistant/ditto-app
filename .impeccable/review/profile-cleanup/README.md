# Profile cleanup

Peyton requested that `/settings/general` lose the unrelated connector, storage and other dashboards. The live URL was inspected read-only; it renders Profile.

The change removes five summary sections and their query subscriptions from `V2AccountLanding`: connected services, connected agents, shared objects, DittoStorage and plan. Identity/profile editing, saved-account switching, Account settings, Language and Log out remain. No route, permission, provider or billing behavior changes.

| Removed summary    | Existing destination                                            |
| ------------------ | --------------------------------------------------------------- |
| Connected services | Customize → Connections → Apps & services (`/connections/apps`) |
| Connected agents   | Customize → Agent integrations (`/ai/agents`)                   |
| Shared with you    | Library shared files                                            |
| DittoStorage       | Customize → Private storage (`/connections/storage`)            |
| Plan               | Settings → Plans & usage (`/settings/usage`)                    |

Broader Settings/Customize consolidation remains DITTO-1192. The Connectors design study is DITTO-1191/PR3400 and is independent of this source cleanup.

Validation: all 29 `V2AccountSurface.test.tsx` tests passed; the focused Profile omission assertion fails against the original component on `20316308e581` (Connected services still present). The fixed source was restored, then typechecked and rebuilt. Touched-file lint and formatting passed with zero warnings; Impeccable detector returned `[]`.

Built simulator browser checks at 390px: no horizontal page overflow, First name draft/reset works, Account settings opens and Back to Account returns focus to its trigger. At 1440px the identity and embedded profile form render with the existing Settings sidebar. Screenshots use synthetic Maya Rivera simulator data, not Peyton's production account. They do not prove real profile writes, live provider access or physical-device behavior.

Reproduce: `bun run build:simulator`, then `SIMULATOR_PORT=3049 SIMULATOR_READY_FILE=/tmp/profile-ready.txt bun scripts/tests/start-simulator-preview.ts`; open `http://127.0.0.1:3049/?snapshot=settings:general`.

Workspace `/Users/peyton/code/ditto/heyditto-stack/workspaces/profile-settings-cleanup-20261021-115055-d870d0`, changed clone ditto-app, branch `codex/profile-settings-cleanup`. Draft only; no merge or production deployment.
