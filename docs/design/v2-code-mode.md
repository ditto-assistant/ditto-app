# Ditto Code mode (V2)

Status: Phase 1 in progress (`feat/v2-code-mode`). Owner intent: Peyton,
2026-09-26.

Ditto Code becomes a **mode** of Ditto, the way chat and code are modes of
Claude, rather than only the `execute_agent_job` tool the main agent calls. The
agent-job tool keeps working; the mode is a first-class place to start, find
and follow code tasks.

## 1. What exists today (2026-09-26, `v2` @ `11c26b8b`, backend `main` @ `82da198e`)

### Frontend

| Piece          | Where                                                                                       | Notes                                                                                                                                                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Surface        | `MainSurface = "agent-tasks"` (`src/hooks/useHomeScreen.ts`)                                | Rendered by `ChatFeed`'s `<Match when={showAgentTasks()}>` inside its own `<Suspense fallback={<AgentTasksSkeleton/>}>`.                                                                                                                             |
| Routes         | `/files/tasks`, legacy `/agents` (`src/lib/viewRoutes.ts`)                                  | `buildViewPath` writes `/files/tasks`.                                                                                                                                                                                                               |
| Shell          | `v2DestinationForSurface("agent-tasks") === "files"` (`src/lib/v2Shell.ts`)                 | Tasks is a **folder inside Folders** (`V2FilesSurface` `V2_STORAGE_FOLDERS`), header title "Tasks" (`V2Shell.tsx`). Not a primary destination.                                                                                                       |
| List + detail  | `AgentTasksSurface` → `AgentJobsList` (637 lines) → `AgentJobCard` / `AgentJobDetail` (626) | Flat list, no repo grouping. Auto-selects running jobs.                                                                                                                                                                                              |
| Transcript     | `AgentEventLog` (929), `JobQAPanel` (107)                                                   | Polls `GET …/agent/jobs/{id}/events?since=` every 3 s while running. Classifies `agent_action`/`agent_observation` heuristically into its own step cards; does **not** reuse `MessagePartsRenderer`.                                                 |
| Follow-ups     | bare `<input>` + Steer/Ask toggle in `AgentJobDetail`                                       | `POST …/agent/jobs/{id}/message {message, kind}` (kind = steer or ask); enabled only when `status==="running" && firstEventAt`. Fire-and-forget, no queue, no draft.                                                                                 |
| Start          | `NewAgentModal` → `createAgentJob` → `requestAgentTask`                                     | `POST /api/v2/users/{uid}/agent/jobs` starts immediately (no approval). `RepoPicker` = GitHub repo combobox + localStorage recents (`src/lib/recentRepos.ts`).                                                                                       |
| In-chat tool   | `JobApprovalCard` (`execute_agent_job` → `job_approval_proposal`)                           | Apply → `POST …/approve`; "Open task" → `requestAgentTask`.                                                                                                                                                                                          |
| Settings       | Connections → **Ditto Code** (`DittoCodeTabContent.tsx`)                                    | Harness/model/instructions only. **No GitHub state.** GitHub lives in Connections → Apps (`AppsTabContent.tsx` `GitHubPanel`).                                                                                                                       |
| GitHub         | `src/api/github.ts`, `src/hooks/useGitHub.tsx`                                              | `GET …/github/status` → `{connected, reauthorizationRequired, connection{installationId?}}`; `GET …/github/repos`; `useGitHubOAuth().connect/prepareAppInstallation`. Install URL hard-coded `https://github.com/apps/ditto-code/installations/new`. |
| Remote control | `RemoteControlComposer` (697) + `/api/v5/sessions/{thread}/turns                            | interrupt`                                                                                                                                                                                                                                           | A **third** "send a turn to a harness" family for gateway/teleport sessions. No queue, steer or draft. |

Chat, by contrast, has one mature pipeline:

- **Feed**: `ChatFeed` (2751) → `MessagesList` → `MessageRow` → `ChatMessage` →
  `MessagePartsRenderer` (3096). Rows are `Memory` input/output pairs of
  `ContentV2` parts (`text`, `tool_call`, `tool_result`, `reasoning`, …);
  live output is a `StreamingAssistant`. Data is hard-wired to
  `useConversationHistory()` (`GET /api/v2/users/{uid}/conversations`) and the
  agent-chat WebSocket (`/api/v5/agents/chat/ws`, frames `stream.start`,
  `chat.content`, `tool.call.progress`, `tool.result`, `stream.done`, …).
- **Composer queue/steer**: `SendMessage` + `src/lib/chatQueueTransport.ts`
  — `turn.submit`, `turn.promote` (steer), `turn.cancel`, `turn.retry`,
  `turn.reorder`, edit leases; REST fallbacks under
  `/api/v5/agents/{id}/chat/messages[/steer|/claim|/{msg}]`. Durable drafts via
  `useComposerDraft`.

### Backend

- `execute_agent_job` (`pkg/api/v2/chatv2-tools.go`) **plans** a job
  (`awaiting_approval`); `POST /api/v2/users/{uid}/agent/jobs` runs one
  directly. Both create only an `agent_jobs` row — **no thread, no
  `chat_agents` row, no branch column**. `agent_jobs.agent_id` is the
  requesting chat's session id.
- Jobs run in Cloud Run (or `localcontainer`) via the execution provider
  registry; the runner posts `…/events` and polls `…/messages` for steers.
  **Only the OpenHands `ditto-code` entrypoint polls `/messages`**; the default
  `pi` harness and BYO CLI harnesses store steers and ignore them.
- Realtime: `agent.job` (snapshot) and `agent.job.event` frames go to
  `user:<uid>`; the app currently uses them only for notifications.
- The chat queue is `agent_chat_messages` + `agent_chat_queue_worker.go`
  (`promptAgentChatQueueTurn` runs a synthetic `PromptV2`). Steer
  (`agent_chat_steer.go`) re-heads the message and cancels the running stream.
  **Nothing in the queue path knows about agent jobs.**
- GitHub: `GET …/github/status` returns `connection.installationId`, read from
  `github_accounts.installation_id` — **which nothing writes**. So every user
  looks "not installed" today, including the Settings install prompt. There is
  no installations endpoint.
- `GET …/agent/jobs` filters by `status` and `kg` only (limit ≤ 50); no repo
  or agent filter.

## 2. Mode model

- A **mode** is a primary destination in the permanent icon rail with its own
  context panel. Code sits after Chats: `Chats · Code · Library · …`. The rail
  label is **Code**; "Tasks" as a user-facing name retires.
- Code is a **view of the existing `agent-tasks` surface**
  (`agentTasksView = "code"` in `useHomeScreen`), not a new `MainSurface`. The
  same surface's `"tasks"` view is the old Tasks folder inside Folders, which
  every pre-existing entry point (approval card "Open task", notifications,
  the Folders tile, the composer menu) still opens, so the simulator harnesses
  that walk that folder are untouched. Adding a real `MainSurface` would have
  meant editing `v2Shell.ts` while the icon-rail PR owns it; the rail PR (§4)
  is where Code becomes a destination, and the entry points move to Code in a
  follow-up that retires the folder view together with its harness scenarios.
- Route **`/code`** (alias `/tasks`) → the Code view; `/files/tasks` and
  `/agents` keep opening the folder view. The open task is remembered per tab
  and scope in sessionStorage (`code:selected:<uid>:<kg>`); a shareable
  `/code?job=<id>` deep link is a follow-up.
- In Code mode the UI may assume a developer: repositories and task status up
  front, no Ditto chat composer, no memories chrome. Still one screen deep for
  the two must-haves: **pick a repo** and **start a task**.

## 3. Surface

```
┌ rail ┐┌ Code panel ─────────────┐┌ main ─────────────────────────────────┐
│ Chats││ Code            [+] [⋯] ││  [GitHub gate, if not ready]            │
│ Code ││ ▾ Pinned                ││  ┌───────────────────────────────────┐  │
│ Libr ││   omniaura/backend  (2) ││  │ What should Ditto Code do?        │  │
│  …   ││ ▾ omniaura/ditto-app ●1 ││  │                                   │  │
│      ││   Fix flaky sidebar …   ││  │ [⎇ omniaura/ditto-app ▾]   [Start]│  │
│      ││   Add Code mode …       ││  └───────────────────────────────────┘  │
│      ││ ▾ omniaura/infra        ││  Recent in omniaura/ditto-app …        │
│      ││ ▸ No repository         ││                                        │
└──────┘└─────────────────────────┘└────────────────────────────────────────┘
```

- **Start view** (no task selected): the start-a-task composer, the repo
  picker, and — on mobile, where there is no context panel — the grouped task
  list under it.
- **Task view**: the task transcript with Back. Phase 1 reuses
  `AgentJobDetail`; Phase 2 replaces it with `ChatFeed` (§7).
- Desktop before the rail lands: the page renders the panel inline as its own
  left pane, so the page is complete on its own. Once `V2CodeSidebarPanel` is
  mounted in the rail's context panel, the inline pane is dropped at desktop
  widths (`showInlinePanel={false}`).

### Context panel — `V2CodeSidebarPanel`

Mirrors the Chats panel (`V2StudioRecentChats`): quiet collapsible section
headers, hover-revealed actions, one organize menu on the section.

- **Organize** (`⋯`):
  - _Group_: **By repository** (default) / **One list**.
  - _Sort repositories by_: **Recent activity** (newest task in the repo) /
    **Manual** (the user's order; repos never ordered fall in after it by
    recency).
  - _New task_ (focuses the composer).
- **Sections**: **Pinned** repositories (pin order, shown even with no tasks,
  so a pinned repo is a one-click start), then repositories, then **No
  repository** (scratch tasks) at the bottom. This is the "collections of
  repos" shape without a server model; server-backed sections can reuse
  `chat-sections` later if pins are not enough.
- **Per repo** (hover/menu): _New task in repo_ (sets the composer's repo),
  _Pin/Unpin_, _Move up/down_ (manual sort, keyboard reachable — no
  drag-only affordance), _Open on GitHub_.
- **Rows**: title (generated title → first prompt line), status dot
  (running/pending/awaiting approval/failed), relative time. An active count
  badge on the repo header.
- Preferences persist per account in localStorage
  (`ditto:code-task-prefs:<uid>`), like the chats rail's `ditto.v2.studioRail`.
- Only coding runs are listed (`executionKind` `agent`); DOCX Studio jobs share
  the table but are not code.

Pure logic lives in `src/components/code/codeTasks.ts` (grouping, sorting,
pins, manual order, prefs) and is table-tested.

### Onboarding gate — `src/components/code/codeGate.ts`

| state        | condition                                                                                                            | inline action                                                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `loading`    | status pending **or placeholder** (the status hook seeds a disconnected placeholder, which must not flash "Connect") | skeleton                                                                                                                              |
| `error`      | status failed with no real answer                                                                                    | Retry                                                                                                                                 |
| `connect`    | `!connected`                                                                                                         | **Connect GitHub** (`useGitHubOAuth().connect`)                                                                                       |
| `reconnect`  | `reauthorizationRequired`                                                                                            | **Reconnect GitHub**                                                                                                                  |
| `install`    | the backend says the Ditto Code app is not installed                                                                 | **Install Ditto Code** (opens the install URL, `prepareAppInstallation` re-checks on focus/callback) + _I've installed it_ (re-check) |
| `unverified` | connected, and the backend cannot say (old backend)                                                                  | composer enabled, quiet hint with the install link                                                                                    |
| `ready`      | connected + installed                                                                                                | —                                                                                                                                     |

Browsing existing tasks is never gated; only starting one is. Because
`installation_id` is never written today, trusting `connection.installationId`
alone would lock every user at `install`. Phase 1 therefore adds backend
`GET /api/v2/users/{uid}/github/installation` (resolves via GitHub
`GET /user/installations` with the user's GitHub-App token and persists
`github_accounts.installation_id`, which also fixes the Settings prompt). The
frontend treats a 404 from that endpoint as "unknown" → `unverified`, so it
degrades to today's behaviour on a backend without it.

### Repo picker — `V2CodeRepoPicker`

A compact trigger chip (`⎇ owner/repo ▾`) that opens a searchable list:
**Pinned**, **Recent** (`recentRepos`), then **Your repositories** (GitHub,
filtered client-side), plus _Use "<typed URL>"_ for any URL and _No
repository_. Keyboard: arrow keys, Enter, Escape; `role="combobox"` +
`listbox`. The chosen repo persists per account as the composer default.

### Start a task

`createAgentJob(uid, {prompt, repoUrl, billingMode: "ditto_tokens", kgID})`
(the existing direct-run endpoint), then `addRecentRepo`, invalidate the job
scope and open the new task in Code. Harness and model come from Settings → Ditto
Code, exactly like the modal. The prompt draft is durable: `useComposerDraft`
with a local-only scope (`agentID = "code:new-task"`), cleared only on a
confirmed start. ⌘/Ctrl+Enter starts. The Workflow (fan-out) tab of
`NewAgentModal` stays reachable from the panel's `+` menu.

## 4. Rail integration (after `feat/v2-icon-rail` merges into `v2`)

Minimal diff, owned by this work:

1. `src/lib/v2Shell.ts`: add `{ id: "code", label: msg("Code"), path: "/code" }`
   to `V2_PRIMARY_DESTINATIONS` after Chats; widen the `path` union;
   make the `agent-tasks` surface resolve to `"code"` while
   `agentTasksView() === "code"` (and to `"files"` for the folder view); add
   `"code"` to `PrimarySurfaceDestination` and `openPrimary` → `openCode`.
2. `V2StudioRailedSidebar`: `<Match when={destination() === "code"}>
<V2CodeSidebarPanel /></Match>`.
3. `V2CodeSurface`: `showInlinePanel={false}` once the rail shows the panel.

Until then the page is reached by `/code` (and the existing Folders → Tasks
tile, which now opens it).

## 5. Simulator

- `?simCodeTasks=1` (`simulatorAgentData.ts`): code tasks across
  `omniaura/ditto-app` (two URL spellings), `omniaura/backend`,
  `omniaura/infra` and one with no repository — running, awaiting approval,
  failed, cancelled, completed. Opt-in, because a running job pulls the old
  Tasks folder into its detail view and the existing harness scenarios do not
  expect that. The original four terminal jobs stay.
- `?simGitHub=ready|uninstalled|unverified|disconnected|reauth`
  (`simulatorGitHub.ts`), plus `configureGitHub({connected, installed,
reauthorizationRequired, repos})`. Without the flag the historical default
  (connected, needing re-auth) is kept.
- `POST …/agent/jobs` creates a pending job so the start flow works end to
  end; `__dittoSimulator.openCode(jobId?)` opens the page or a task.
- `bun run test:simulator-code-mode` (`scripts/tests/simulator-code-mode.ts`)
  drives the gate states, repo grouping, organize menu, open/back and a start
  against a built simulator.

## 6. Phase 1 PRs

1. **ditto-app → `v2`: Code page** — this doc, `codeTasks`/`codeGate` +
   tests, `V2CodeSurface`, `V2CodeSidebarPanel`, `V2CodeRepoPicker`, start
   composer, `/code` route, header title "Code", simulator fixtures.
2. **backend → `main` (not merged): `GET …/github/installation`** — resolve +
   persist the Ditto Code installation; unit tests with a fake GitHub.
3. **ditto-app → `v2`: rail destination** — §4, after `feat/v2-icon-rail`.

## 7. Phase 2 — one feed, one queue, one steer

The goal: a code task is **a conversation**. It renders in `ChatFeed`, is
composed in `SendMessage`, and queues/steers through the same queue — with the
difference ("this turn goes to a container") hidden behind one executor
interface. That deletes the Code-specific transcript and input stack.

### 7.1 Target model

- **Every code task has a thread.** `agent_jobs.thread_id` (new, nullable,
  FK `chat_threads`) and a thread with `metadata.kind = "code_task"`,
  `metadata.codeTask = {jobId, repoUrl, harness}` (no CHECK-constraint change;
  `thread_kind` stays `normal`). The thread belongs to a per-user
  `code` chat agent so it never appears in the chats rail. Follow-up runs on
  the same task append to the same thread (`agent_jobs.thread_id` many→one).
- **Runner events become thread pairs and stream frames.** A backend projector
  maps job events into the chat model:

  | job event                        | chat model                                                        |
  | -------------------------------- | ----------------------------------------------------------------- |
  | initial prompt / `user_message`  | pair `input` text (steer vs ask as `sourceContext.codeTask.kind`) |
  | `agent_action`                   | `tool_call {id, name, args}` + `tool.call.progress` frame         |
  | `agent_observation`              | `tool_result {id, output}` + `tool.result` frame                  |
  | `agent_answer`, final `output`   | `text` part + `chat.content`                                      |
  | `startup_phase`, `status_change` | `stream.start`/`prompt.status` + a status part                    |
  | job terminal                     | `stream.done`; pair finalised                                     |

  Frames go to `thread:<uid>\0<threadID>` like any chat turn, so ChatFeed's
  socket pipeline (`planStreamEvent` → `startRemoteStream`/`appendRemoteStream`
  …) renders a running container live — no 3 s polling.

### 7.2 The executor interface (backend — where queue/steer actually diverge)

`agent_chat_messages` stays the single queue. The worker claims a message and
dispatches on the thread's executor:

```go
type TurnExecutor interface {
    // Run starts or delivers one claimed queue message.
    Run(ctx context.Context, msg QueuedTurn) (TurnOutcome, error)
    // Steer interrupts or redirects the in-flight turn with msg.
    Steer(ctx context.Context, msg QueuedTurn) error
    // Cancel stops the in-flight turn.
    Cancel(ctx context.Context, threadID string) error
    Capabilities() ExecutorCapabilities // queue, steer, ask, attachments, edit
}
```

- `chatExecutor` = today's `promptAgentChatQueueTurn` (synthetic `PromptV2`);
  steer = re-head + `CancelActivePromptStream`.
- `containerExecutor`:
  - job running and ready (`firstEventAt`): `Run` delivers the message to the
    runner (`kind: steer`, or `ask` for an ask-marked message) and completes
    the queue row when the runner acknowledges it; `Steer` is the same
    delivery at the head of the line.
  - job still booting: leave the row `queued` (the queue is the buffer that
    is missing today — messages are no longer lost before `firstEventAt`).
  - job terminal: `Run` starts a **continuation job** on the same thread and
    workspace (`parent_job_id`), so "send" after completion just works.
  - `Cancel` = `POST …/agent/jobs/{id}/cancel`.
- Runner parity: `pi_entrypoint.sh` and the BYO `harness_entrypoint.sh`
  poll `/messages` (today only OpenHands does); without this a steer to the
  default harness is stored and ignored.

### 7.3 Frontend adapters

The frontend needs two seams, both introduced as pure refactors with the chat
implementation first:

```ts
// What ChatFeed renders. MessagesListProps already is most of this.
interface ConversationSource {
  key: Accessor<string> // scroll identity / reset key
  messages: Accessor<readonly Memory[]> // oldest-first pairs, stable ids
  streaming: Accessor<StreamingAssistant | null>
  pagination: {
    hasNextPage: Accessor<boolean>
    isFetchingNextPage: Accessor<boolean>
    fetchNextPage(): void
  }
  status: {
    isLoading: Accessor<boolean>
    isError: Accessor<boolean>
    hasCachedFeed: Accessor<boolean>
    refetch(): void
  }
  failed?: Accessor<readonly ChatSocketEvent[]>
  compactions?: Accessor<readonly CompactionEntry[]>
}

// What SendMessage sends through. chatQueueTransport already is most of this.
interface TurnTransport {
  kind: "chat" | "container"
  capabilities: Accessor<{
    queue: boolean
    steer: boolean
    ask: boolean
    attachments: boolean
    edit: boolean
    reorder: boolean
    stopLabel: "stop" | "cancel-run"
  }>
  isRunning: Accessor<boolean>
  canDeliverNow: Accessor<boolean> // container: running && firstEventAt
  submit(input: TurnInput): Promise<SubmitDisposition> // "starting" | "queued"
  steer(messageID: string): Promise<void>
  cancel(target: { messageID?: string; turnID?: string }): Promise<void>
  queue: Accessor<ChatQueueState>
}
```

With §7.1–7.2 in place, a code-task thread's `ConversationSource` **is** the
chat one (`useConversationHistory` keyed by the task thread), and its
`TurnTransport` is the chat transport with a container capability set (no
attachments or edits yet, ask supported, Stop means "cancel run"). The only
container-specific frontend code left is the capability table and the task
header (repo, branch/PR, status, artifacts sheet).

Without the backend (a fallback, not the target), a client-side
`jobEventsConversationSource` could map `AgentJobEvent[]` → `Memory[]` per the
table above and a `containerTransport` could post to `/message` with a local
queue. It removes the renderer duplication but keeps polling and a second
queue, so it is only worth building if §7.1 slips.

### 7.4 What it deletes

| code                                     | lines | fate                                                                                                    |
| ---------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------- | ----------------------- |
| `AgentEventLog.tsx`                      | 929   | deleted (tool cards come from `MessagePartsRenderer`; the startup stepper becomes a status part)        |
| `JobQAPanel.tsx`                         | 107   | deleted (ask/answer are ordinary pairs)                                                                 |
| `AgentJobDetail.tsx`                     | 626   | shrinks to a ~150-line task header (status, repo, PR link, cancel, artifacts); the steer/ask input goes |
| `AgentJobsList.tsx` + `AgentJobCard.tsx` | 794   | replaced by `V2CodeSidebarPanel` + the mobile list                                                      |
| `useAgentJobEvents` polling              | ~80   | deleted                                                                                                 |
| `RemoteControlComposer.tsx`              | 697   | candidate: remote-controlled sessions are another `TurnTransport` (`/api/v5/sessions/{id}/turns         | interrupt`) — same seam |

Roughly 2.3k lines of parallel feed/input code, and one fewer queue.

### 7.5 Migration

1. Backend: `thread_id` column + `code` agent + projector writing pairs for
   **new** jobs, behind a flag; backfill is optional (old jobs keep the
   Phase 1 detail view via `thread_id IS NULL`).
2. Backend: `containerExecutor` + queue dispatch by executor; runner `/messages`
   polling for `pi`/BYO harnesses.
3. Frontend: extract `ConversationSource` / `TurnTransport` with the chat
   implementation only; the scroll harness (`test:simulator-scroll`) and
   stability harness must stay green — this is the ChatFeed regression surface.
4. Frontend: a code task with a `thread_id` opens in ChatFeed + SendMessage
   with container capabilities; tasks without one keep `AgentJobDetail`.
5. Delete §7.4 once no supported job lacks a thread (or after a backfill).

### 7.6 Risks

- **ChatFeed is the scroll/Suspense regression surface.** Injecting a source
  must keep row identity keyed by stable ids and keep the per-surface
  `<Suspense>`; run both simulator harnesses on every step.
- **Event volume.** OpenHands emits many small actions; projecting each to a
  frame is fine for the socket but the pair must be compacted (group actions
  per iteration) or the feed becomes a log. `ActivityGroup` already groups
  tool calls; verify with a long real run.
- **Steer semantics differ by harness.** Until every runner polls `/messages`,
  the transport must advertise `steer: false` for those harnesses rather than
  accept and drop the message.
- **Continuation jobs** change billing and workspace lifetime; they need the
  same approval/billing rules as `ExecuteAgentJob`.
- **The approval card and notifications** link by job id; `/code?job=` must
  keep resolving job → thread.
- **GitHub App token scope.** A GitHub-App user token only sees repositories
  the app can access; "installed on the wrong account/org" presents as a
  missing repo. The picker should say so and link to the installation's
  repository settings.

## 8. Out of scope for Phase 1

Branch/PR model (no `branch` column; PRs are unstructured observations),
server-side repo search (client-side filter over `…/github/repos`), server
sections for repos, and the multi-agent Workflow fan-out redesign (still in
`NewAgentModal`).
