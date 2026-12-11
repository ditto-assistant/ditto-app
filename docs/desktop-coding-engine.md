# Desktop coding engine: local harness jobs

Goal: let Ditto's workflow engine send coding sub-tasks to the harnesses
installed on a person's computer (Claude Code, Codex, Cursor, Grok, OpenCode,
Pi), so those tasks use the person's own subscriptions instead of cloud
runners billed in Ditto credits. When a local
[CLIProxy](https://github.com/router-for-me/CLIProxyAPI) is running, its
inference is used automatically.

This is the first vertical slice: **Claude Code**, end to end, plus CLIProxy
detection. Everything else is registered and reported, but not yet dispatched.

## Shape

```
workflow engine (backend agentjobs)        ← not wired yet (see "Stubbed")
        │  coding_jobs.* relay actions
        ▼
CodingJobDispatcher  desktop/runtime/src/coding-jobs.cjs
  ├─ harness registry   desktop/runtime/src/harness-registry.cjs
  ├─ CLIProxy detection desktop/runtime/src/cliproxy.cjs
  └─ startProvider      desktop/runtime/src/code-providers.cjs
        │  private IPC pipe (start / events / approvals / cancel)
        ▼
T3 provider worker   desktop/runtime/vendor/provider-t3 (DITTO-1606 port)
        │  ClaudeAdapter → Claude Agent SDK
        ▼
claude CLI  ──► CLIProxy on 127.0.0.1 (auto)  or  the CLI's own login
```

`LocalRuntime` (`desktop/runtime/host.cjs`) owns one dispatcher as
`runtime.jobs`. Jobs share its selected project, provider state directory
and shutdown drain. They do not reuse its interactive approval dialog:
unattended jobs decline permission requests. Constructing it starts no work.

## Ported vs. stubbed

| Area                                                       | Status                    | Notes                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Harness registry                                           | **New**                   | One list for Claude, Codex, Cursor, Grok, OpenCode and Pi: binary discovery (moved from `code-providers.cjs`, same search order), runtime, dispatchability, inference routes. Accepts backend harness ids (`claude-code`).                                                             |
| Claude Code runtime                                        | **Ported** (DITTO-1606)   | T3 `ClaudeAdapter` in the isolated provider worker. Now dispatchable.                                                                                                                                                                                                                  |
| Codex, Cursor, Grok runtimes                               | Ported, dispatch disabled | Already drive interactive Ditto Code. Dispatch needs per-harness env isolation (for example, inherited `OPENAI_*` gateways) and its own tests.                                                                                                                                         |
| OpenCode                                                   | **Stubbed**               | Detected (`~/.opencode/bin`, PATH). Upstream `packages/provider-opencode` is not vendored; no adapter yet.                                                                                                                                                                             |
| Pi                                                         | **Stubbed** for dispatch  | Desktop's sandboxed Pi (`pi-runner.cjs`) serves interactive Ditto Code only. A standalone `pi` CLI is detected, not driven.                                                                                                                                                            |
| CLIProxy detection                                         | **Ported**                | From ditto-cli `src/agents/cliproxy.ts`: EasyCLIProxyAPI `config.toml`, `CLIPROXY_BASE_URL`/`CLIPROXY_API_KEY`, loopback only, no redirects, 5 s probe of `/v1/models`. Never throws; reports `ready`, `unreachable`, `no_key`, `unauthorized`, `empty`, `invalid` or `misconfigured`. |
| CLIProxy inference for Claude                              | **Ported**                | Env plan from ditto-cli `planClaude`: `ANTHROPIC_BASE_URL` (proxy root), `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_MODEL`; strips API keys, custom headers and Bedrock/Vertex/Foundry selectors.                                                                                              |
| CLIProxy inference for other harnesses                     | Stubbed                   | Codex (Responses API config), OpenCode and Pi (OpenAI-compatible provider) are planned.                                                                                                                                                                                                |
| Upstream CLIProxyAPI `config.yaml`                         | Stubbed                   | Not read. Set `CLIPROXY_BASE_URL` and `CLIPROXY_API_KEY`.                                                                                                                                                                                                                              |
| Job dispatch API                                           | **New**                   | `CodingJobDispatcher`: in-process API plus `dispatchRelayAction` for a cloud relay.                                                                                                                                                                                                    |
| Cloud transport (workflow engine → app)                    | **Stubbed**               | `coding_jobs.*` actions are defined but not registered on `/api/v5/desktop/tools/ws`. Backend `agentjobs` has no "desktop" runner yet; it still runs Cloud Run with BYO keys or platform Pi.                                                                                           |
| Opt-in setting and UI                                      | Stubbed                   | The relay takes `allowDispatch`; no Settings toggle or job list exists yet.                                                                                                                                                                                                            |
| Job persistence                                            | Stubbed                   | In memory. A restart forgets queued jobs and idempotency keys; running jobs are cancelled on quit, never resumed.                                                                                                                                                                      |
| T3 orchestration-v2 (threads, checkpoints, worktrees, git) | Not ported                | Jobs run one turn in the chosen project folder. No per-job worktree, checkpoint or diff capture.                                                                                                                                                                                       |
| Resume across jobs                                         | Not ported                | Each job is a new native session (`sessionId` = job id).                                                                                                                                                                                                                               |
| Interactive questions                                      | Not supported             | A harness that asks a follow-up question fails the job (existing worker behavior).                                                                                                                                                                                                     |

## Inference routing

`inference` on a request is `auto` (default), `cliproxy` or `subscription`.
Ditto Router is never a fallback.

| Mode           | CLIProxy ready with a model for the harness | Otherwise                                         |
| -------------- | ------------------------------------------- | ------------------------------------------------- |
| `auto`         | CLIProxy                                    | the CLI's own login, with the reason on the job   |
| `cliproxy`     | CLIProxy                                    | job fails with `cliproxy_unavailable` (retryable) |
| `subscription` | the CLI's own login; detection is skipped   | same                                              |

The model is the requested one if the proxy lists it, otherwise the proxy's
first `claude-*` id. The subscription route removes inherited
`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_CUSTOM_HEADERS` and
`ANTHROPIC_API_KEY`, so a Desktop launched from a `heyditto claude` shell
cannot route a job to Ditto Router. Detection is cached for 10 s across a
fan-out.

## Dispatch contract

```js
const job = runtime.jobs.dispatch({
  requestId: "…uuid…", // idempotency key; required
  harness: "claude-code", // registry id or backend alias
  prompt: "Fix the failing test", // ≤ 12,000 characters
  workspace: "/abs/path", // optional; must be inside the chosen project
  inference: "auto", // auto | cliproxy | subscription
  model: "claude-sonnet-4-6", // optional
  origin: { workflowId, jobId }, // optional correlation labels
  timeoutMs: 1_800_000, // 10 s – 2 h; default 30 min
})
await runtime.jobs.wait(job.id) // { status: succeeded | failed | cancelled, output, inference, error, … }
```

- A repeated `requestId` with the same body returns the original job; a
  different body is `request_conflict`.
- At most 2 jobs run and 16 queue; beyond that `busy` (retryable).
- Workspaces are resolved with `realpath` and must sit inside a folder the
  person chose in Desktop. Queued jobs are rechecked when they start.
- Permission requests are declined. A host can pass an `approve` policy to
  the dispatcher; `LocalRuntime` does not.
- Snapshots, capabilities and relay results never contain the proxy key.

Relay actions (`CODING_JOB_RELAY_ACTIONS`): `coding_jobs.capabilities`,
`coding_jobs.dispatch` (requires `allowDispatch`; ignores any `workspace`),
`coding_jobs.get` and `coding_jobs.cancel`. Relay views report project names,
not paths, and cap output at 16,000 characters.

## Verification

- `node --test desktop/runtime/tests/{harness-registry,cliproxy,coding-jobs}.node-test.cjs`
  after `bun run desktop:build:providers` (or `bun run test:desktop-native`).
- Two vertical-slice tests run the real provider worker and Claude adapter
  against a fake `claude` CLI. They assert the CLI received the CLIProxy
  route (or, with no proxy, no inherited Router variables).

## Next steps

1. Backend: a `desktop` execution target in `agentjobs` that leases a
   connected Desktop and calls the `coding_jobs.*` actions over the desktop
   tools relay, with Desktop's opt-in.
2. Desktop: register the actions on the relay, add the Settings opt-in and a
   job list, and persist jobs (with their idempotency keys) in the local store.
3. Enable Codex dispatch (subscription, then CLIProxy via the Responses
   API), then port the OpenCode adapter and a Pi CLI runner with CLIProxy as
   an OpenAI-compatible provider.
4. Per-job git worktrees and result diffs, from T3 orchestration-v2.
