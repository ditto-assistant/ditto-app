# Desktop coding engine: local harness jobs

Ditto's agent jobs and workflow engine can run a coding task on the person's
own computer, with the coding tools and subscriptions installed there:
Claude Code, Codex, Cursor, Grok, OpenCode and Pi. These jobs use no Ditto
credits: no cloud runner, no Ditto inference. When a local
[CLIProxy](https://github.com/router-for-me/CLIProxyAPI) is running, its
inference is used automatically.

The backend half is ditto-assistant/backend#5802 (DITTO-3838).

## Shape

```
workflow step / agent / API  ── executionTarget: "desktop"
        │  backend: billing_mode local_subscription → execution/desktop provider
        │  desktoptools.FindLease(uid, "coding_jobs")
        ▼
/api/v5/desktop/tools/ws?advertise=coding_jobs     (opt-in, per account)
        ▼
CodingJobsRelay      desktop/runtime/src/coding-jobs-relay.cjs
        ▼
CodingJobDispatcher  desktop/runtime/src/coding-jobs.cjs
  ├─ harness registry      harness-registry.cjs, harness-env.cjs
  ├─ CLIProxy detection    cliproxy.cjs
  ├─ git isolation         coding-job-git.cjs   (worktree → ditto/job-<id> branch)
  ├─ job record            coding-job-store.cjs (restart-safe, no secrets)
  └─ runner reports        coding-job-reporter.cjs ──► heartbeat / events / status
        ▼
Claude, Codex, Cursor, Grok   T3 provider worker (code-providers.cjs)
OpenCode, Pi                  cli-harness.cjs (non-interactive CLI)
        ▼
CLIProxy on 127.0.0.1 (auto)  or  each CLI's own sign-in
```

`LocalRuntime` (`desktop/runtime/host.cjs`) owns the dispatcher as
`runtime.jobs`. Main (`desktop/codingJobs.ts`) owns the relay, the opt-in and
the `desktop:coding-jobs` IPC. The renderer shows the opt-in and recent jobs
in Settings → Local computer (`src/components/desktop/DesktopCodingJobs.tsx`)
and keeps the relay linked (`src/desktop/DesktopCodingJobsRelayController.tsx`).

## What is ported

| Area                        | Status | Notes                                                                                                                                                                                                                                         |
| --------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Harness registry            | Done   | One list for the six harnesses: binary discovery, runtime, inference routes and env isolation. Accepts backend ids (`claude-code`).                                                                                                           |
| Claude, Codex, Cursor, Grok | Done   | T3 adapters (DITTO-1606 port) in the isolated provider worker.                                                                                                                                                                                |
| OpenCode, Pi                | Done   | `cli-harness.cjs`: `opencode run --standalone --format json --archived`; `pi --mode json -p --no-session --no-approve --exclude-tools ask_question`. Text and tool events stream; cancel kills the process group.                             |
| CLIProxy detection          | Done   | Port of ditto-cli `cliproxy.ts`: EasyCLIProxyAPI `config.toml` or `CLIPROXY_BASE_URL`/`CLIPROXY_API_KEY`, loopback only, 5 s probe.                                                                                                           |
| CLIProxy inference          | Done   | Claude (Anthropic API root), Codex (`model_provider` overrides on the Responses API), Grok (launch-scoped `GROK_HOME`), OpenCode (`OPENCODE_CONFIG_CONTENT`), Pi (launch-scoped agent dir). Cursor has none: Cursor's service runs inference. |
| Job dispatch API            | Done   | `dispatch`, `get`, `list`, `wait`, `cancel`, `capabilities`, `dispatchRelayAction`.                                                                                                                                                           |
| Per-job worktrees and diffs | Done   | From T3 orchestration: each job gets a worktree from `HEAD` on `ditto/job-<id>`; changes are committed there (its checkpoint) and the result carries the branch, commit, stat, files and patch.                                               |
| Job record                  | Done   | `provider-runtime/coding-jobs.json` (0600). Results and idempotency keys survive restarts; a job cut off by a quit is `interrupted` (retryable) and its worktree changes are committed to its branch.                                         |
| Cloud transport             | Done   | Relay advertises `coding_jobs`; the backend finds it with `FindLease` and runs the job through its `desktop` execution provider.                                                                                                              |
| Runner reports              | Done   | Jobs from the cloud report like a cloud runner: heartbeats, progress events and the final status with output and branch, using the job's own token.                                                                                           |
| Opt-in and UI               | Done   | Off by default, stored per account as a one-way hash. Settings shows the connection, CLIProxy, each harness's route and recent jobs with Cancel.                                                                                              |
| Upstream CLIProxyAPI YAML   | No     | Not read. Set `CLIPROXY_BASE_URL` and `CLIPROXY_API_KEY`.                                                                                                                                                                                     |
| Resume across jobs          | No     | Each job is a new native session.                                                                                                                                                                                                             |
| Interactive questions       | No     | Unattended jobs decline permission requests; OpenCode rejects remaining asks itself.                                                                                                                                                          |

## Inference routing

`inference` is `auto` (default), `cliproxy` or `subscription`. Ditto Router
is never a fallback.

| Mode           | CLIProxy serves a model for the harness | Otherwise                                         |
| -------------- | --------------------------------------- | ------------------------------------------------- |
| `auto`         | CLIProxy                                | the CLI's own sign-in, with the reason on the job |
| `cliproxy`     | CLIProxy                                | the job fails `cliproxy_unavailable` (retryable)  |
| `subscription` | the CLI's own sign-in; no detection     | same                                              |

The model is the requested one if the proxy serves it, else the newest
preferred model (Sonnet, then Opus, then GPT and Gemini for OpenCode and Pi;
GPT for Codex), else the first matching one. `capabilities()` reports each
harness's `cliproxyModel`, so Settings shows the exact route.

Every route strips inherited Ditto launch variables (`harness-env.cjs`):
`DITTO_INFERENCE_API_KEY`, `DITTO_ROUTER_MCP_KEY`, `DITTO_SESSION_ID` and
similar always, and anything else only when its value carries a Ditto
signal (a heyditto.ai URL, a `ditto_*` key, a ditto-cli `GROK_HOME`, Ditto
`X-Ditto-*` headers). The person's own `OPENAI_*`, `XAI_API_KEY`,
`GROK_HOME`, `CODEX_HOME` and Pi settings stay. A Codex set up with
`heyditto codex-app` is refused with `ditto_routed`, since its own sign-in
would bill Ditto. Launch folders for Grok and Pi live under the provider
state directory, hold no key, and are removed after the run.

## Dispatch contract

```js
const job = runtime.jobs.dispatch(
  {
    requestId: "…uuid…", // idempotency key; required
    harness: "claude-code", // registry id or backend alias
    prompt: "Fix the failing test", // ≤ 48,000 characters
    workspace: "/abs/path", // optional; inside the chosen project (ignored over the relay)
    inference: "auto", // auto | cliproxy | subscription
    model: "claude-sonnet-4-6", // optional
    isolation: "worktree", // worktree (default) | none
    origin: { workflowId, jobId }, // optional correlation labels
    timeoutMs: 1_800_000, // 10 s – 2 h; default 30 min
    runner: { jobId, token }, // optional: report to this Ditto job
  },
  { apiBase, account } // relay only: linked Ditto API and account key
)
await runtime.jobs.wait(job.id) // { status, output, inference, isolation, result, error, … }
```

- A repeated `requestId` with the same body returns the original job, also
  after a restart; a different body is `request_conflict`.
- At most 2 jobs run and 16 queue; beyond that `busy` (retryable).
- Workspaces are resolved with `realpath` and must sit inside a folder the
  person chose in Desktop; queued jobs are rechecked when they start.
- A folder that is not a git repository (or has no commits) runs in place;
  the job reports why.
- Relay views carry project names, never paths, the prompt, the proxy URL or
  any key; output is capped at 16,000 characters and the patch at 32,000. A
  relay only sees and cancels its own account's jobs.
- Reports go only to the API Desktop is signed in to (https, or loopback in
  development). The runner token is never stored, logged or returned.

Relay actions: `coding_jobs.capabilities`, `coding_jobs.dispatch` (needs the
opt-in), `coding_jobs.get` (`id` or `requestId`) and `coding_jobs.cancel`.
Errors are `{ok: false, retryable, error, code}`.

## Verification

```sh
bun run desktop:build:providers
node --test desktop/runtime/tests/*.node-test.cjs
bunx vitest run --config vitest.desktop.config.ts desktop/codingJobs.test.ts
bunx vitest run src/components/desktop/DesktopCodingJobs.test.tsx src/desktop/DesktopCodingJobsRelayController.test.tsx
```

- The Claude slice runs the real provider worker and adapter against a fake
  `claude` CLI, with and without a fake CLIProxy, and checks no inherited
  Router variable reaches it. Codex and Grok run the real worker against
  fake CLIs; OpenCode and Pi run `cli-harness.cjs` against fake CLIs.
- Git isolation, restart recovery and runner reports run against real git
  repositories and a fake Ditto API.

## Known limits

- Workflow planning and synthesis still use Ditto's model; only the coding
  sub-jobs move to Desktop.
- There is no "run on Desktop" picker in the web app; agents, workflow steps
  and API callers choose it.
- Turning the opt-in off stops new jobs; running ones continue and can be
  cancelled in Settings.
- On the CLIProxy route, Codex and OpenCode still keep their own session
  records in the person's `CODEX_HOME` and OpenCode database.
