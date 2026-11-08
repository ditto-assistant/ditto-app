# Conversational Home, phase 2

Epic: [DITTO-2404](https://omniaura-team.atlassian.net/browse/DITTO-2404).

A user returns after dinner and asks what needs them. Home focuses the recent
sources already available in the active space, explains the result, and offers
useful panels to keep. A follow-up can change that view without leaving Home.
The normal chat entry remains available for work beyond the Home snapshot.

## First preview

Enable with `?homeChat=1`. This branch is a draft preview, not a production
rollout. The opt-in survives login and reloads in the current tab; `?homeChat=0` turns it off. Other tabs without an opt-in keep the existing Home.

- An in-place composer sends a bounded source snapshot to the existing
  authenticated, stateless inference endpoint. No chat-agent tools, source
  mutations, messages to others, task approvals or background actions.
- Strict list/gallery/brief plans refer to source IDs from that snapshot.
  The application owns layouts, images and navigation. No generated HTML,
  scripts, arbitrary URLs or executable component properties.
- A returned filter focuses the existing Home; Show everything clears it.
  A response can also explain the available evidence and compose panels.
- Pin/unpin panels, move pins earlier, and show/hide Home sections. Preferences
  and pinned snapshots are **device-local**, scoped by account and workspace.
  Pinning does not imply server storage, sharing, live queries or indexing.
- Recent sources are bounded selections: currently five chats, four themes,
  six images, five documents and up to thirty recorded task entries. The
  assistant receives titles/excerpts and status where available, not entire
  conversations, file contents or image pixels. It must explain missing data
  rather than claim a complete search or invented totals.
- Account/workspace changes abort requests; stale and partial results are not
  published. Source navigation reuses existing authorized app surfaces.
  Missing pinned references remain explicitly unavailable. Generated briefs
  are saved snapshots; source links resolve current available records.

## Delivery tickets

| Ticket     | Scope                                                             |
| ---------- | ----------------------------------------------------------------- |
| DITTO-2406 | Strict panel protocol and stateless assistant lifecycle           |
| DITTO-2407 | In-place Home chat, filters and answers                           |
| DITTO-2408 | Responsive source-backed panel renderer                           |
| DITTO-2409 | Device-local pins and customization                               |
| DITTO-2410 | Isolation, lifecycle, mobile and shell regression verification    |
| DITTO-2411 | Durable cross-device versioned dashboard definitions              |
| DITTO-2412 | Variables, refreshable views, notebook narrative and typed charts |
| DITTO-2413 | Preview/apply/undo conversational customization                   |
| DITTO-2414 | Sharing with explicit audience and source permissions             |
| DITTO-2415 | Permission-aware index of saved dashboards and custom cards       |
| DITTO-2416 | Render Home and cards as MCP Apps inside Claude                   |
| DITTO-2417 | MCP discovery and reopening tools backed by the catalog           |

The future tickets are not implemented by the first preview. Reuse the existing
mentioned-links work DITTO-2397 and month card DITTO-2394 as later catalog
adapters. DITTO-1887 embeds third-party MCP Apps _in Ditto_; DITTO-2416 exports
Ditto's Home/card UI _to an MCP host_. They are separate directions.

## Design references and decisions

- [Datadog dashboard variables](https://docs.datadoghq.com/dashboards/template_variables/):
  make filters inspectable and distinguish exploration from explicitly saved views.
- [Datadog notebooks](https://docs.datadoghq.com/notebooks/):
  combine a useful explanation with evidence panels; future time controls and
  version history must be explicit.
- [Datadog sharing](https://docs.datadoghq.com/dashboards/sharing/shared_dashboards/):
  adopt lifecycle controls, while enforcing Ditto graph and source access for
  each reader instead of silently inheriting the creator's access.
- [Cursor Canvas](https://cursor.com/docs/agent/tools/canvas):
  saved, reopenable views are useful; publishing a snapshot is distinct from
  a live view. No publishing in this phase.
- [Claude Dashboards](https://support.claude.com/en/articles/17454700-get-started-with-claude-dashboards):
  expose selection/query and freshness when adding refreshable visual analysis.
- [MCP Apps overview](https://apps.extensions.modelcontextprotocol.io/api/documents/overview.html):
  declared UI resources, host capability negotiation, sandbox/CSP and text
  fallback form the transport. A searchable dashboard catalog is separate work.

## QA journey

Ask what needs attention, inspect a source, request a visual collection, pin it,
reload, hide a section and restore it. Clear filters and continue into a normal
chat. Repeat on mobile and in another graph/account. Exercise inference failure,
cancellation, unavailable storage and malformed/unknown source output. Confirm
that `#main-content` stays mounted through cold data changes and navigation.

## Data canvas extension (DITTO-2426)

The next stacked preview adds bounded read-only data planning, fetching and
presentation. Calendar reads resolve an owned Google account and calendar;
recorded-memory statistics resolve the active canonical graph. The companion
backend PR is ditto-assistant/backend#4331 (`codex/home-assistant-auth`).
No production connection or credentials are copied into its isolated preview.

The app renders calendar agendas, timelines, line/bar/area/scatter plots and
statistics. Models select layouts and validated dataset references; the app
owns dates, counts, titles and factual data responses. Missing data is an
unavailable state, not an empty success or unrelated fallback cards. Calendar
results identify their account/calendar and preserve source timezone and
exclusive all-day ends. Statistics count recorded memory pairs, not inferred
productivity. Complete sparse buckets are zero-filled before plotting.

Explicit forecasts use a disclosed trailing-seven-day mean over complete
observations, never model-generated values or invented confidence intervals.
A horizon up to 31 days (including the next calendar month) requires sufficient
recent history. This is a baseline for recorded-memory volume, not a prediction
of future life events. Old pinned forecast windows may no longer qualify.

Device-local v2 pins store a validated fixed-window query recipe and backend
identity, never Calendar event bodies. Refresh reads the source again with
current authorization, without another model call. Fetched pin data uses an
isolated, non-persisted query cache. Existing v1 pins migrate in place.

QA covers all-day/DST dates, partial results, empty/unavailable states, negative
and single-point chart geometry, source inspection, fixed-window refresh,
account/graph/backend changes, and full-width one/two/three-column layouts.
Use local simulator `?homeChat=1&homeData=1` for clearly synthetic Calendar and
memory fixtures. Hosted previews use the backend's explicitly simulated Google
connections for the QA roster; a personal account needs its own authorized
preview connection before claiming live Calendar verification.

## Apps on Home (DITTO-2427)

A compact app connection card sits beneath the Home composer, outside the
header. It links to existing app management. In personal Main, a feature-gated
"Suggest apps for me" action reuses the existing memory-based recommendation
service and shows up to two eligible, unconnected apps. It labels personalized
recommendations separately from popular fallbacks and resets on account,
space, or feature changes. Connections remain an explicit user action. Partial
inventories must not be presented as an exact global count or a false zero state.
