# Video Studio: the local video agent

Status: P1 (DITTO-3645, epic DITTO-3579). It covers the Desktop runner that
drives the Video Studio tools with a model on the user's Mac. The tools
themselves, their gates and the relay are in
[video-studio-bridge.md](video-studio-bridge.md).

## Role

A cloud agent and the user settle the story: storyboard, narration, and
later the final review and post copy. Those stay with frontier models. The
**inner loop** that follows is many small, checkable steps:

- write the scenes;
- tune holds so each scene's action lasts at least as long as its narration;
- adjust the manifest and fixtures;
- record, render, build;
- QA and fix.

`desktop/runtime/src/video-agent.cjs` runs that loop on any OpenAI-compatible
`/chat/completions` endpoint with tool calling: Ollama, vLLM, or an MLX
server.

## How it runs

- **Same session and policy as the relay.** Each episode opens
  `VideoService.createSession()` and calls the same `video_*` tools. A local
  STOP, the Video Studio switch, path confinement and the action log apply
  unchanged. A `local_stopped` or `video_studio_disabled` result ends the
  episode at once, and the episode's simulator stops with it.
- **Setup is deterministic.** Before the model's first turn the runner starts
  the simulator, writes the approved manifest and renders the narration, so
  the model starts from line lengths it can plan holds against.
- **Typed tools, not a shell.** The model sees the short tool names
  (`sim_snapshot`, `scene_write`, `scene_record`, `cut_build`, `cut_qa`, …)
  as OpenAI function schemas, under the "Ditto Video" persona and a compact
  skill card. `slug`, `repo` and the episode's `simId` are filled in by the
  runner. Job tools are polled to completion before the model sees them.
  Results are compact JSON with a per-scene `timing` block
  (`actionSec` vs `voSec`). `video_deliver` is not offered: delivery stays a
  user action.
- **`ask_frontier`** escalates a `story`, `review`, `copy` or `fixture-design`
  question to Ditto Router with the signed-in user's token and no tools. Each
  call is counted.

## Fallback

The whole rest of the episode moves to a frontier model on Ditto Router when
the local endpoint:

- is unreachable or answers an HTTP error (`local_unreachable`);
- misses the per-call timeout (`local_timeout`);
- emits `maxParseFailures` unusable tool calls (`local_tool_parse`);
- repeats the same failing call three times (`local_stuck`);
- has no QA-passing cut after `localTurnBudget` turns (`local_no_progress`);
- claims to be done a second time without a passing `cut_qa` on the current
  cut and full narration coverage (`local_unverified_finish`).

The runner never accepts an unverified finish: it sends the model back with
what is missing, up to twice, whichever model is running.

The transcript carries over, minus the malformed turn. Quality is the same;
only cost differs. Mode `local` disables fallback (for eval), and mode
`frontier` skips the local model.

## Settings

A Desktop setting in `userData/video-agent.json`:

| Field                                                               | Default                                                       |
| ------------------------------------------------------------------- | ------------------------------------------------------------- |
| `baseUrl`                                                           | `http://127.0.0.1:11434/v1` (Ollama). Loopback `http://` only |
| `model`                                                             | empty: the endpoint's first listed chat model                 |
| `frontierModel`                                                     | `anthropic/claude-sonnet-5.5`                                 |
| `mode`                                                              | `auto` (local with fallback), `local`, `frontier`             |
| `callTimeoutSec`, `maxParseFailures`, `maxTurns`, `localTurnBudget` | 180, 3, 80, 40                                                |

Capability IPC (`desktop/capabilities.ts`): `videoStudio.agent-status`,
`videoStudio.set-agent-settings`, `videoStudio.run-local` (an approved
storyboard; returns the episode, which runs in the background) and
`videoStudio.cancel-local`. One episode runs at a time. Storyboard approval
happens in chat today, so the Studio view has no "Run locally" button yet.

## Rewards and transcripts

Each episode appends one JSON line to `<work dir>/agent-episodes.jsonl`:

- `cutQaPass`;
- `actionCoversVo` per scene and `allScenesCoverVo`;
- `locatorFailuresFinal` and `locatorFailuresTotal`;
- `lufs` and `lufsInRange` (−16 ±0.5);
- `frontierEscalations` and `escalationsByTask`;
- `success` (all of the above), with engine, fallback, turns, tool calls,
  parse failures, tokens and wall time.

The transcript is written in the OpenAI chat format with its tool schemas to
`<work dir>/agent/<episode>.json`, the format the fine-tune data uses.

## Eval

`node scripts/video-studio/eval-local-agent.cjs` runs the storyboards in
`scripts/video-studio/storyboards/` (the Ledgerly invoice demo and the Ditto
X repost demo) on each engine and reports success, `cut_qa` pass,
action ≥ VO, escalations, fallbacks and median wall time, local vs frontier.

- `--world sim` (default) uses `scripts/video-studio/sim-world.cjs`, a
  deterministic stand-in for the video tools: element names from the
  storyboard's `world.routes`, durations from the steps and from narration
  word counts. It measures whether a model can drive the tool loop, not the
  recorder or the engine.
- `--world real --repo-dir owner/name=<checkout>` drives the real
  VideoService and needs the engine's dependencies.

The frontier key is read from `DITTO_ROUTER_KEY`. Without a local endpoint
the harness runs frontier only and says so.
