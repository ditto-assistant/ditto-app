# Video Studio: cloud agents drive video tools on a paired Mac

Status: P0 design (DITTO-3580, epic DITTO-3579). It covers the contract between
the backend, the Ditto Desktop runtime and the video engine. Product scope,
the simulator contract and the phased plan are in the Video Studio design doc.

## 1. Decision: no new bridge

Every Ditto chat agent runs in the cloud. When a chat asks for a demo video,
a cloud agent has to record, compose and render on the user's own Mac,
because the simulator build, Playwright, ffmpeg and OmniSynth all run there.

The Local Computers project (epic DITTO-3253) already ships the channel that
does this:

| Piece                     | Where                                                                                                                        | What Video Studio reuses                                                                                                                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Device-bound relay socket | backend `pkg/services/desktopcomputer` (`GET /api/v5/desktop/computer/ws`); Desktop `desktop/runtime/src/computer-relay.cjs` | Transport. The Mac connects outbound only. Auth is user Bearer plus a per-device key challenge against an enrolled, non-revoked `hosts` row. Calls cross API replicas over private chatbroker wake topics |
| Turn sessions             | `desktopcomputer.TurnSession` (`open` / `call` / `close` frames keyed by `turnID`)                                           | One session per chat turn per Mac                                                                                                                                                                         |
| Policy executor           | `desktopcomputer.Executor` with `computerpolicy`                                                                             | Kill switches, Take over arbitration, classification, scoped expiring grants, per-action approval cards, `computer_actions` audit, Stop all                                                               |
| Mac-local policy          | `computer-local-policy.cjs` (local STOP, denied apps)                                                                        | A local STOP also stops video tools                                                                                                                                                                       |
| Tool exposure to agents   | backend `pkg/api/v2/chat_local_computers.go` (named tools, `computer` target param, prompt context)                          | Same registration and target resolution                                                                                                                                                                   |

Video Studio adds **tools to that relay**, not a channel. The older
`/api/v5/desktop/tools/ws` lease relay (OmniSynth music turns) is not device
bound, so new local tools do not use it.

## 2. Tools

The cloud-facing names are `video_*`. The same names go over the wire in
`call` frames (`params.name`). Every tool takes the standard optional
`computer` parameter (`host:<uuid>` or Mac name; it defaults to the chat's
selected computer). Every tool also takes `slug`, the video project, except
the `sim_*` tools and `video_job_status`, which key on `repo` or `jobId`,
and `video_voice_list`, which needs no project.

| Tool                    | Input → output                                                                                                                                                | Class   | Mode |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ---- |
| `video_sim_start`       | `{repo, scenario?}` → `{simId, url, controlApiVersion}`                                                                                                       | act     | job  |
| `video_sim_stop`        | `{simId}` → `{ok}`                                                                                                                                            | act     | sync |
| `video_sim_snapshot`    | `{simId, route?}` → `{a11yTree, screenshot (JPEG, ≤1 MiB), inflight}`                                                                                         | observe | sync |
| `video_sim_control`     | `{simId, op: scenario\|setFlags\|override\|clock\|latency\|emit, args}` → `{ok, state?}`                                                                      | act     | sync |
| `video_scene_write`     | `{slug, scene, steps:[…]}` → `{file}` (DSL compiled to `record.ts`)                                                                                           | act     | sync |
| `video_manifest_update` | `{slug, jsonPatch}` → `{ok, errors[]}`                                                                                                                        | act     | sync |
| `video_scene_record`    | `{slug, simId, scenes?}` → `{events, durationSec, locatorFailures[]}`                                                                                         | act     | job  |
| `video_voice_render`    | `{slug}` → `{lines:[{key, durSec, aligned}], creditsUsed}`                                                                                                    | act     | job  |
| `video_voice_list`      | `{provider?, language?}` → `{providers:[{id, where, capabilities, models?, available, voices[]}]}`                                                            | observe | sync |
| `video_music_render`    | `{slug, strudel?, seconds?}` → `{file, lufs, durationSec, targetSec}` (OmniSynth)                                                                             | act     | job  |
| `video_cut_build`       | `{slug, audioOnly?}` → `{mp4, srt, durationSec, lufs}`                                                                                                        | act     | job  |
| `video_cut_inspect`     | `{slug, at: number[] \| "scenes"}` → `{contactSheet (JPEG), frames[]}`                                                                                        | observe | sync |
| `video_cut_qa`          | `{slug}` → `{visibility, lufs, overlaps[], captionIssues[], flagAudit, durationSec}`                                                                          | observe | sync |
| `video_post_copy`       | `{slug, title, short, long?, hashtags?}` → `{file, title, short, long?, hashtags}`                                                                            | act     | sync |
| `video_deliver`         | `{slug, title, aspects?, thumbnail?, thumbnailAt?}` → `{folder, mp4ArtifactId, srtArtifactId, cuts?, thumbnails?, postCopyArtifactId, visibility, flagAudit}` | act     | job  |
| `video_job_status`      | `{jobId, waitSec? ≤ 60}` → `{state, progress?, result?, error?}`                                                                                              | observe | sync |

`video_deliver` uploads only the finished outputs of that slug, and only to
the user's own Library (§4), all under `videos/<slug>/`: the MP4 and SRT,
then for each requested `aspects` entry (`9:16`, `1:1`) a cut from
`video-engine reframe` with its re-wrapped SRT (the result lists the
engine's framing `warnings` per cut), the 1280x720 and 720x1280 cover JPEGs
from `video-engine thumbnail` unless `thumbnail: false`, and the post copy
`video_post_copy` saved, as `post-copy.md` with the fields in its metadata.
A retry of the same delivery reuses every artifact it already uploaded and
skips finished reframes. `video_post_copy` writes `out/post-copy.json` in the
work dir; the cloud agent writes the copy from the manifest's narration and
scene names. Desktop validates it and refuses em-dashes, a short list of hype
words and repeated exclamation marks. It is never a third-party publish, so it is
`act`, not `sensitive`. Anything that would post outside the user's account
(Drive share, socials) is not a P0 tool.

### 2.0 Feature-flag publish gate

A video must not show a feature its audience cannot use without saying so
(DITTO-3648). The recorder captures the simulator's flag state at the start
of every scene. `video_cut_qa` reports `flagAudit`, which lists every shown
flag that is not GA in the registry snapshot (Ditto, GrowthBook, or a stub
for LaunchDarkly; see `packages/video-engine/README.md`) and what covers it:
a beta lower-third burned into the cut, or an override with a reason in
`video.json`.

`video_deliver` re-runs the audit and attaches it, trimmed to each flag's
status, any overrides and the issues, to both Library artifacts' metadata
with the manifest's `visibility`. A cut whose `visibility` is `public` is
refused with `video_flag_audit_failed` in three cases: the audit fails, it
cannot run (the refusal keeps the underlying code, such as
`video_tool_timeout`, and any install hint), or the manifest declares no
`flags`. `private` (the default) and `library` cuts deliver either way, with
the audit attached; an audit that could not run says `ran: false` and
`declared: null`. The qa child gets the user's token, by env only, when the
audit reads the Ditto registry: the manifest declares `flags` or a recorded
scene turned a flag on, and `flags.registry.source` is `ditto`, missing or
unrecognized.

`video_deliver` reads `video.json` once. QA audits a private copy of that
snapshot, and visibility, credentials and the reuse key all come from it, so
an edit on disk during delivery cannot change what is gated. While a delivery
runs, `video_manifest_update` and `video_scene_write` for that video return
`video_project_busy`. A retry reuses earlier uploads only when the new audit
matches the one they carry.

### 2.1 Long-running work

`Hub.Invoke` gives each call at most 90 s, and the relay never retries a call
whose outcome is unknown. Builds, recordings and renders take minutes, so
those tools are **jobs**:

1. A job tool starts the work on the Mac and returns
   `{jobId, state: "running"}`, or the final result if it finishes within
   about 20 s.
2. The agent calls `video_job_status {jobId, waitSec}`. This is a long poll of
   up to 60 s, and the result arrives on the terminal state.
3. Jobs are **idempotent by key**: `(tool, slug or repo, hash of arguments and
inputs)`. Repeating a call after `computer_unknown_outcome` attaches to the
   running or finished job instead of starting a second one. That makes the
   no-retry rule safe for video tools.
4. Jobs live in the Desktop main process. They are cancelled by local STOP,
   by Stop all, or by Desktop quitting. Status then reports
   `state: "cancelled"` with the reason.

### 2.2 Results over the wire

Results stay under the relay's frame limits (6 MiB read and 4 MiB Desktop
JSON responses). Images are JPEG, downscaled to at most 1 MiB. MP4, audio and
frames never cross the socket. They stay in the work dir, and only
`video_deliver` moves them, over HTTPS (§4).

## 3. Gates

All of these must pass, in this order:

1. **Backend flags:** `local_computers` **and** `video_studio` (new, default
   off) for the user. With either off there are no `video_*` tool schemas and
   no prompt text, the same "zero churn" rule as `computer_*`.
2. **Personal owner chat:** the same rule `computer_*` uses.
3. **`desktopcomputer.Executor`:** kill switches and Take over arbitration,
   then open, then `computerpolicy.ClassifyAction`, then grant or approval,
   then dispatch, then audit. `video_*` names are added to the classifier
   (observe and act as in §2). Unknown `video_*` names stay `sensitive`.
4. **Mac-local:**
   - Video Studio is off until enabled in Desktop settings
     (`desktop/capabilities.ts` capability `video-studio`).
   - A local STOP refuses everything.
   - Each tool checks its own arguments (below).

**Path confinement.** The cloud never sends a filesystem path.

- `repo` is a key (`owner/name`). It resolves only to a checkout the user
  registered on that Mac for Video Studio.
- `slug` matches `^[a-z0-9][a-z0-9-]{0,63}$`.
- Writes are confined to `<repo>/.ditto/videos/<slug>/` and to the work dir
  `~/.ditto/studio/<repo>/<slug>/`.
- `video_sim_start` runs only the `[simulator]` `build` and `serve` commands
  from the repo's own committed `.ditto/config.toml`. The cloud cannot supply
  a command.

**Video tools and the Computer Use helper.** Video tools do not need the
native Computer Use helper. They need no Screen Recording or Accessibility
permission, because the recorder drives its own headless Chromium. The relay
connects when either Computer Use or Video Studio is enabled. A turn's `open`
returns the tools that are actually available.

## 4. Local → cloud calls

The Mac calls the API over HTTPS with the signed-in user's token, the same
token the relay uses. It opens no new socket.

| Need                 | Endpoint                                                                                                                                                      | Notes                                                                                                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Narration            | `POST /api/v5/media/tts` (DITTO-3583)                                                                                                                         | ElevenLabs key stays server side. Returns audio plus character alignment. Bills the user's credits. Gated on `video_studio`                                               |
| Flag registry        | `GET /api/v5/features/rollout?keys=` (DITTO-3648)                                                                                                             | Each flag's global reach (`enabled`, `rolloutPct`, `planGated`, `ga`). No overrides and no user data. Gated on `video_studio`                                             |
| Library delivery     | Existing Library artifact upload (MP4 admitted by byte sniff, SRT as `application/x-subrip` text validated as SubRip, JPEG thumbnails, post copy as markdown) | The result names the artifact IDs. The cloud agent links them in chat. A backend that refuses `application/x-subrip` (400) gets the captions as a `.srt.md` text artifact |
| Simulator generation | The simulator-bootstrap Ditto Code job (DITTO-3584)                                                                                                           | The cloud agent starts it with existing Ditto Code tools. The job opens a PR on the repo. The Mac just pulls                                                              |
| Music composition    | OmniSynth `compose` on Ditto Router                                                                                                                           | Unchanged. `render` is local and free                                                                                                                                     |

### 4.1 Google Drive: not wired

The demo-video skill delivers to Drive through the Drive connector:
`stage_file`, a PUT of the bytes, then `googledrive` `resumable_upload` (MP4)
or `upload_file` (SRT, `application/x-subrip`). Video Studio has no
`drive: true` option, because no backend path lets the Mac do this with its
own token:

- `stage_file` and the connected-app actions are agent tools only, offered to
  inference endpoints and MCP sessions (`automationexec`, `withFileStaging`).
  There is no REST endpoint that a signed-in user token can call to mint an
  upload slot or run `googledrive__resumable_upload`.
- The cloud agent has the Drive tools but not the files, which stay on the
  Mac until `video_deliver` puts them in the Library.

Either of these would close the gap: a user-token endpoint that mints a
`stage_file` slot and runs one allowlisted Drive upload action for the
caller's own connection, or a Drive action that imports a Library artifact by
id on the server. Until then the agent links the Library artifacts, and a
user who wants Drive copies runs the skill's Drive steps.

## 5. Threat model

| Threat                                                     | Control                                                                                                                                                                |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A stolen or replayed user token drives someone's Mac       | Device-key challenge on every relay connection, and revocation from the phone (DITTO-3254). Tokens alone grant nothing                                                 |
| A prompt-injected agent spends credits or overwrites files | `act` approval or a short scoped grant per Mac. Path confinement. Repo commands only from committed config. TTS billing is visible per job                             |
| Customer repo code runs on the Mac                         | It runs only when the user starts it, from a repo the user registered. There is no network access beyond the recorder's allowlist, and no secrets in the simulator env |
| Exfiltration through results                               | Results are schema-checked JSON and small images. Files leave only by `video_deliver`, to the user's own Library                                                       |
| A runaway job                                              | Local STOP and Stop all cancel jobs. Each job has a hard wall-clock limit (30 min)                                                                                     |
| A cross-user request                                       | Hub routing is keyed by `(userID, hostID)`. A host must be owned and enrolled (`lookupOwnedEnrolledHost`)                                                              |

## 6. Offline and failure behaviour

- **No Mac online:** the Executor fails fast with `computer_offline` before
  parking any approval. The agent tells the user to open Ditto Desktop on a
  paired Mac and turn on Video Studio. A "no Desktop online" tool result is a
  normal outcome, not an error toast.
- **Video Studio off on the Mac:** `open` omits `video_*`, and a call returns
  `video_studio_disabled`.
- **Missing local dependency** (uv, ffmpeg, Playwright Chromium, omnisynth):
  the tool returns `video_dependency_missing` with the install command. It
  never falls back silently.
- **Unknown outcome:** re-issue the same call. The job key attaches to the
  existing job (§2.1).

## 7. Ownership

- **ditto-app `desktop/runtime`:**
  - `video-service.cjs` (jobs, tools, path confinement);
  - routing `video_*` in `computer-relay.cjs` and the open catalog;
  - the `video-studio` capability.
- **ditto-app `packages/video-engine`:** the engine CLI that the service
  invokes (DITTO-3581).
- **backend:**
  - the `video_studio` flag;
  - `video_*` schemas, target resolution and prompt text in
    `pkg/api/v2/chat_local_computers.go` (or a sibling file);
  - classifier entries in `computerpolicy`;
  - `POST /api/v5/media/tts`.
- **Shared layer changes stay minimal:**
  - classifier entries;
  - a tool-name set extension;
  - the relay connecting when Video Studio alone is enabled.

  These follow the Local Computers design and are reviewed there.
