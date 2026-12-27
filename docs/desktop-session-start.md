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
  `node_modules`, adds `node_modules/**` to the packaged files and unpacks it
  beside the ASAR, because the CLI hands its own hook and server scripts to
  harnesses by path. Notices go to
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

Beside the switch, **Permissions** caps what a session Ditto starts may do
without asking, per account: **Ask first** (the default; each permission
request goes to Ditto for the person to answer), **Edit files without asking**
(`acceptEdits`, heyditto's `--yellow`) or **Skip all permission checks**
(`bypass`, `--yolo`). The cloud chooses a session's `permissionMode`, but
Desktop refuses one above this cap with `disabled` before heyditto runs.
Turning session starts off resets the cap to Ask first.

Under **Project folders**, the active account can approve multiple local
project folders via **Add project folder** (which opens the native Electron
directory picker in the main process — the renderer cannot supply arbitrary
paths) and remove them with **Remove**. These extra folders are stored per
account under the same one-way account hash in `session-start.json` (up to 32
absolute paths per account, preserved if session starts are toggled off and
back on). They are merged and deduplicated with LocalRuntime's active
workspace (when one is selected). Adding or removing a folder immediately
re-runs inventory collection and sends `host.inventory` to `/api/v5/hosts/ws`.

The host connection is the Ditto device network connection
(`devices.cjs`). Turning on the opt-in does not connect the computer by
itself; Settings says so when the device network is off.

## Inventory

`desktop/runtime/src/session-start.cjs` (`SessionStartHost`) collects the
inventory with:

```sh
heyditto harnesses --json --project <dir> [--project <dir>…]
```

`--project` is passed for LocalRuntime's active workspace (if selected) plus
each additional approved project folder saved for the active account,
deduplicated in order. The CLI reports installed harnesses, sign-in state,
which harnesses it can start headless, inference routes and known models per
route, CLIProxy status, the profile's default route and Ditto endpoint, and
the projects.

While opted in, the connection's `hello` carries `capabilities.sessionStart:
true` and `capabilities.inventory`. When the opt-in is off, or no inventory
could be read, it carries `sessionStart: false` and no inventory.

Refresh rules:

- after each `welcome` (connect or reconnect);
- every 5 minutes while connected;
- on window focus, at most every 30 seconds;
- immediately when the opt-in changes, the active account changes, the
  active workspace changes, or an approved project folder is added or removed.

Each refresh compares the inventory without `collectedAt`. An unchanged
inventory sends nothing. A changed one sends `host.inventory`. Turning session
starts on or off sends `host.capabilities`. A bundled CLI too old to know
`harnesses` advertises nothing, and Settings asks for a Desktop update.

## `session.start`

For each `session.start` frame Desktop:

1. Ignores a frame without a UUID `requestId`.
2. Returns the first answer again for a repeated `requestId`, so a redelivery
   never starts a second session. Answers are kept in memory (the last 256;
   one still launching is never evicted), and successful starts also in
   `session-start-requests.json` under userData (`0o600`, atomic writes), so
   that holds across a restart. Refusals are not remembered: the same request
   may succeed once the person changes something.
3. Refuses with `disabled` when the account has not opted in, the
   `permissionMode` is above the local cap, or the connection has no key or
   hostId; `invalid_request` for an unknown `permissionMode` or a `model`,
   `endpoint` or `worktree` starting with `-`; `unknown_project` when no
   project folder is chosen; and `busy` when 4 sessions it started are running
   or launching. A launch holds its slot from before heyditto runs until it
   answers.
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
   heyditto's codes pass through (including `invalid_request` and
   `not_startable`); an unknown code becomes `launch_failed`, and the host key
   is redacted from any message. Desktop keeps the tail of heyditto's stdout,
   so the result line survives noisy output.

The started session connects as this machine and announces itself with
`startRequestId`. The backend links it to the request and delivers the prompt
as its first turn; from then on it is an ordinary Remote Control session.

## Sessions started here

Settings lists sessions Desktop started (harness, project, route, model,
title, when, status) with **Stop**, only to the active, opted-in account. The
CLI's result includes the session's `pid` (Desktop drops it before forwarding
the result). heyditto starts each session detached as its own process group.
Desktop checks every 15 seconds whether the group is still alive
(`kill(-pid, 0)`), so the harness and its tools are tracked even after the
group leader exits. Stop signals the group on macOS and Linux. On Windows it
runs `taskkill /T` on the process tree asynchronously, so a slow taskkill
never blocks the main process. SIGTERM comes first; after 3 seconds Desktop
escalates to SIGKILL (or `taskkill /T /F`) if the group is still alive. A
signal that fails leaves the session running so Stop can be tried again. A
result without a `pid` is listed as **Started**: Desktop can't watch or stop
it, and it holds no slot.

Sessions stop with Desktop, the same as Remote Control: on quit, sign-out, an
account switch and unlinking this computer. Turning "Let Ditto start coding
sessions on this computer" off also stops them: once off, that account can no
longer see or stop them from Settings. They run with that account's host key,
so they do not outlive its other services.

Output from heyditto is kept as a bounded tail (the last 4 MiB of stdout and
8,000 characters of stderr), held as chunks and joined once, so noisy output
costs no repeated copying.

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

## Organization workflow access

Every device starts with fleet access off. Enable personal coding sessions
first. In **Settings → Local computer → Organization workflow access**, enter
the organization's UUID and workflow UUID, choose a Git project and select
**Review access**. The native Desktop confirmation displays both IDs and the
absolute project path. Only approve workflows whose editors you trust.

Each local account has one grant per device. This lets the selected workflow
start Codex with the person's CLIProxy subscription. The session uses the
default permission mode even if personal sessions allow more. It must use a
new worktree with no workflow-supplied endpoint or model. A worktree does
not isolate the user's files.

Configure a dedicated subscription-only CLIProxy v8 instance and follow the
[CLI fleet instructions](https://github.com/ditto-assistant/ditto-cli/blob/main/docs/remote-session-start.md#volunteer-a-machine-for-one-organization-workflow)
for the private local quota settings file. The bundled CLI uses recent
observations from the loopback proxy. The machine shares its remaining quota
percentage and available CPU and memory with Ditto. Authentication data
stays local. If the settings file is missing or no recent observation exists,
the host stays out of rotation.

**Revoke workflow access** blocks new fleet sessions. Use **Stop** to end
running sessions. Turning off personal coding sessions also removes this
account's grant. Repeat enrollment separately on each machine.
