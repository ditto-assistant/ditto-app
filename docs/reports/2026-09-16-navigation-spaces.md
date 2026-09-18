# V2 navigation spaces

AI and Connections have their own primary destinations. Settings holds account,
personal preferences, data controls, developer controls, and help. Tasks remains
under Folders; conversations with agents and connected services remain in Chats.

```mermaid
flowchart LR
  Ditto --> Chats
  Ditto --> Folders
  Ditto --> AI
  Ditto --> Connections
  Ditto --> Social
  Ditto --> Settings
  Chats --> Conversations["Main Ditto, agents, connected conversations"]
  Chats --> Archive
  Folders --> Content["Files, folders, projects, memories"]
  Folders --> Tasks
  AI --> Agents["Agent context and tools"]
  AI --> Workflows
  AI --> Dittos["Dittos and memory spaces"]
  AI --> Models["Models and routing"]
  Connections --> Apps["Connected / Browse / Needs attention"]
  Connections --> MCP["MCP servers and tools"]
  Connections --> Code["Ditto Code and Teleport"]
  Connections --> Storage["Private storage and secrets"]
  Social --> People["Friends and discovery"]
  Settings --> Account["Account, companies, plans and usage"]
  Settings --> Preferences["Appearance, accessibility, keyboard, voice, notifications"]
  Settings --> Data["Import, Passport, data controls"]
  Settings --> Developer["Developer tools"]
  Settings --> Help["Feedback and About"]
```

## Navigation contract

- Desktop has five primary rail destinations, a persistent Settings utility,
  and the existing resizable contextual sidebar.
- Mobile keeps Chats, Folders, and Social in its dock. Its menu exposes AI,
  Connections, and Settings directly, with a back action from each directory.
- The memory selector continues to select memory context. It is not an agent
  selector. AI and Connections retain it because their content can be scoped to
  the active memory.
- The registry in `src/lib/navigationSpaces.ts` owns page membership and
  canonical configuration URLs. The same mapping generates capability links.
- Existing feature gates still apply to both navigation and content.

## Canonical routes

| Destination | Routes                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| AI          | `/ai/agents`, `/ai/workflows`, `/ai/groups`, `/ai/models`, `/ai/router`                                                                     |
| Connections | `/connections/apps`, `/connections/mcp`, `/connections/ditto-code`, `/connections/teleport`, `/connections/storage`, `/connections/secrets` |
| Tasks       | `/files/tasks`                                                                                                                              |
| Archive     | `/chat/archive`                                                                                                                             |
| Social      | `/friends`                                                                                                                                  |
| Settings    | `/settings/:tab` for personal, account, data, and developer pages                                                                           |

Old `/settings/...` links for moved pages still resolve to their owning
destination. `/agents` remains a Tasks compatibility alias. Browser history
retains the existing replace-on-in-app-navigation policy; pushed links and
Back/Forward restore their destination and preserve `?graph=`.

## Data and interaction boundaries

The Agents directory reads the first-class agent registry. Configuring an agent
loads its complete main session before opening the existing editor, preserving
context and allowed tools. It does not seed editable configuration from compact
sidebar metadata.

The Connections directory combines native and catalog integrations, defaults to
connected services, and reuses existing manage/connect flows. Failed status
requests show a retry state instead of pretending a service is disconnected.

Each configuration surface has its own Suspense boundary. The shell and its
focused controls stay outside it. Agent rows and connection dialogs retain
identity during same-scope refreshes. Scope changes must clear retained data.

This change adds no new backend capabilities or placeholder destinations. Native
billing behavior is unchanged. Simulator validation uses sample data and cannot
prove production OAuth, billing, or backend availability.

## Validation

- 348 tests passed across the 19 changed unit-test suites.
- 54 additional Files and QuickSearch regression tests passed.
- Typecheck, changed-file lint/format checks, capability manifest check, and
  simulator build passed.
- The desktop/mobile hierarchy scenarios visited AI and Connections pages,
  Settings, Archive, Social, and Folders → Tasks. Both preserved the original
  `#main-content` node throughout.
- Two Connections stability scenarios preserved dialog drafts, focus, and
  scroll through query resets. Three mobile configuration scenarios passed,
  including 320px and 390px layouts.
- Seven applicable desktop/mobile scroll scenarios passed; the mobile-only
  sidebar scenario was correctly skipped on desktop. These cover folder
  filtering, sidebar opening, returning to a conversation, and connector
  composer focus during refresh.
- Agents Configure and New Agent flows were inspected in the simulator without
  saving. Desktop/mobile dark and mobile light layouts were inspected. A remote
  Gmail logo failed DNS resolution and displayed its fallback icon.

The isolated development preview runs at `http://127.0.0.1:3003/` using simulator
data. The existing authenticated preview on `localhost:3000` was preserved.
