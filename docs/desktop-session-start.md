# Coding sessions Ditto starts on this computer (Desktop)

Ditto can start a coding session on one of a person's machines (a MacBook, a
Mac mini) with a chosen harness, model and inference route, then drive it with
the existing Remote Control tools. Each machine is its own Remote Control host
on `/api/v5/hosts/ws` with a stable `hostId`. This page covers Ditto Desktop's
side. The wire contract is host protocol v1.2 in ditto-cli
[`docs/remote-session-start.md`](https://github.com/ditto-assistant/ditto-cli/blob/main/docs/remote-session-start.md);
the backend side (hostbridge v1.2, `list_remote_hosts`, `get_remote_host`,
`start_remote_session`) is
[ditto-assistant/backend#5802](https://github.com/ditto-assistant/backend/pull/5802).

## Ditto CLI is the only launcher

Desktop does not launch coding harnesses for Ditto itself. It runs the Ditto
CLI (`heyditto`) bundled with this Desktop release, the way Claude Desktop runs
its own Claude Code:

- `package.json` pins `@heyditto/cli` to an exact version. Development resolves
  it from the repository's `node_modules`. Packaging
  (`scripts/desktop-heyditto-cli.mjs`, called by `stage-desktop-package.mjs`)
  copies the package and its production dependency closure under the app's
  `node_modules`, unpacked beside the ASAR, because the CLI hands its own hook
  and server scripts to harnesses by path. Notices go to
  `channel-sidecars/licenses/heyditto-cli/`.
- `desktop/runtime/src/heyditto-cli.cjs` resolves `dist/cli.js` (not the
  self-updating `entry.js`) and maps an `app.asar` path to `app.asar.unpacked`.
  A `heyditto` on PATH is never used; a separately installed CLI is the
  person's own and is left alone.
- Every call runs on Desktop's Electron with `ELECTRON_RUN_AS_NODE=1`. The CLI
  starts sessions with `process.execPath` and its own entry script, so they run
  on the same Electron and inherit that variable.
- Both CLIs share `~/.config/heyditto` (sign-in, profiles), so a session Desktop
  starts follows the same profile defaults as a terminal launch. Inference is
  the CLI's choice: Ditto Router endpoints (credits), `--cliproxy` (the
  person's proxy, no credits) or `--mcp-only` (the harness's own sign-in).
  Desktop never scrubs or rewrites inference environment variables.

Remote Control and Teleport (`remote.cjs`) use the same resolver.

## The opt-in

Settings → Local computer → **Coding sessions from Ditto** has the switch
"Let Ditto start coding sessions on this computer". It is per Ditto account
and off by default. `desktop/sessionStart.ts` stores it as a one-way account
hash in `session-start.json` under userData (never a uid or token), with the
same symlink refusal and atomic `0o600` write as the session persistence
store. Only the account this computer is linked to can change it, and the host
connection always reads the opt-in of the account it runs as.

The host connection is the Ditto device network connection
(`devices.cjs`). Turning on the opt-in does not connect the computer by
itself; Settings says so when the device network is off.

## Inventory

`desktop/runtime/src/session-start.cjs` (`SessionStartHost`) collects the
inventory with:

```sh
heyditto harnesses --json --project <dir> [--project <dir>…]
```

`--project` is the project folder chosen in Desktop (LocalRuntime's selected
workspace). The CLI reports installed harnesses, sign-in state, which harnesses
it can start headless, inference routes and known models per route, CLIProxy
status, the profile's default route and Ditto endpoint, and the projects.

While opted in, the connection's `hello` carries `capabilities.sessionStart:
true` and `capabilities.inventory`. When the opt-in is off, or no inventory
could be read, it carries `sessionStart: false` and no inventory.

Refresh rules:

- after each `welcome` (connect or reconnect);
- every 5 minutes while connected;
- on window focus, at most every 30 seconds;
- immediately when the opt-in changes, the active account changes, or the
  person chooses another project folder.

Each refresh compares the inventory without `collectedAt`. An unchanged
inventory sends nothing. A changed one sends `host.inventory`. Turning session
starts on or off sends `host.capabilities`. A bundled CLI too old to know
`harnesses` advertises nothing, and Settings asks for a Desktop update.

## `session.start`

For each `session.start` frame Desktop:

1. Ignores a frame without a UUID `requestId`.
2. Returns the first answer again for a repeated `requestId` (in memory, last
   256 requests), so a redelivery never starts a second session.
3. Refuses with `disabled` when the account has not opted in or the connection
   has no key or hostId, `unknown_project` when no project folder is chosen,
   and `busy` when 4 sessions it started are still running.
4. Otherwise runs, with the frame's known fields on stdin:

   ```sh
   heyditto host start --project <dir> [--project <dir>…]
   ```

   env: the inherited environment plus `ELECTRON_RUN_AS_NODE=1`,
   `DITTO_API_KEY` (Desktop's host key for this account), `DITTO_HOST_ID`
   (this connection's `hostId`, so the session announces as this machine),
   `DITTO_HEYDITTO_SOURCE=desktop`, and a `PATH` with `~/.local/bin`,
   `~/.bun/bin`, `/opt/homebrew/bin` and `/usr/local/bin` first (an app opened
   from Finder has a minimal PATH). Inherited `DITTO_API_KEY` and
   `DITTO_HOST_ID` are replaced, never used.

5. Forwards the CLI's `session.start.result` line. heyditto validates the
   frame against its own inventory (harness, project, route, CLIProxy, Ditto
   endpoint, sign-in), maps it to flags (`-m`, `--cliproxy`, `--mcp-only`,
   `--endpoint`, `--worktree`, `--yellow`, `--yolo`) and starts a detached
   `heyditto <harness> --headless --remote-start-id <requestId> …` in the
   project, logging to `~/.config/heyditto/cli/host-sessions/<sessionId>.log`.
   Desktop and `heyditto host` therefore share one validation and launch path.
   An unknown error code becomes `launch_failed`, and the host key is redacted
   from any message.

The started session connects as this machine and announces itself with
`startRequestId`. The backend links it to the request and delivers the prompt
as its first turn; from then on it is an ordinary Remote Control session.

## Sessions started here

Settings lists sessions Desktop started (harness, project, route, model,
title, when, status) with **Stop**. When the CLI's result includes the
session's `pid`, Desktop checks it every 15 seconds and Stop signals its
process group (SIGTERM, then SIGKILL after 3 seconds). Without a `pid` the
session is listed but cannot be stopped from Desktop.

Sessions stop with Desktop, the same as Remote Control: on quit, sign-out, an
account switch and unlinking this computer. They run with that account's host
key, so they do not outlive its other services.

Keys are never logged. Diagnostics keep at most the last 500 characters of
the CLI's stderr, with the key redacted.

## Files

- `desktop/runtime/src/heyditto-cli.cjs`: bundled CLI resolution, harness PATH.
- `desktop/runtime/src/session-start.cjs`: inventory, change detection,
  `session.start`, session tracking.
- `desktop/runtime/src/devices.cjs`: advertises it on the host connection,
  sends `host.inventory`/`host.capabilities`, answers `session.start`.
- `desktop/sessionStart.ts`: opt-in store, `desktop:session-start` IPC.
- `src/components/desktop/DesktopSessionStart.tsx`: the Settings section.
- `scripts/desktop-heyditto-cli.mjs`: packaging.

Tests: `desktop/runtime/tests/session-start.node-test.cjs` (with
`fixtures/fake-heyditto.cjs`), `desktop/runtime/tests/devices.node-test.cjs`,
`desktop/sessionStart.test.ts`, `DesktopSessionStart.test.tsx` and
`scripts/tests/desktop-heyditto-cli.test.mjs`.
