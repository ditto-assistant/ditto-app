# Native dependency and notice boundaries

This is an inventory of the source and installed package notices. It is not a
licensing-policy decision or authorization to distribute a release.

- Extracted T3 systems: MIT, pinned source hashes in `docs/desktop-migration/sources`.
- Effect 4.0.5 transport and the isolated Effect 4.0.0-rc.115 provider ABI: MIT.
- Local QR/archive closures: qrcode 1.5.4, pngjs 7.0.0, dijkstrajs 1.0.3,
  yazl 3.3.1 and buffer-crc32 1.0.0 declare MIT in their package metadata.
- Claude Agent SDK 0.3.276: package metadata says `SEE LICENSE IN README.md`;
  its LICENSE.md states Anthropic PBC all rights reserved and refers to
  https://code.claude.com/docs/en/legal-and-compliance. That dependency's notice
  must not be described as covered by T3's MIT license.
- Telegram is a separate executable. Its source NOTICE describes the helper
  and gotd/td and go-keyring under MIT; credential material is not bundled by
  ordinary private builds.
- Discord is a separate executable under the repository license. Its Beeper
  discordgo dependency at 254c365ffed5 is BSD-3-Clause, gorilla/websocket is
  BSD-2-Clause, imroc/req/v3 is MIT, refraction-networking/utls is BSD-3-Clause
  and go-keyring is MIT; their texts are in the helper's
  `THIRD_PARTY_LICENSES/`. See the native source NOTICE.

Discord helper lineage (DITTO-1606):

| Part                                                                                             | Origin                                                                                                             | Status                                  |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| Stdio protocol, session, directory, messages, receipts, nonce (`main.go` outside the rows below) | Peyton Spencer, ditto-desktop c6ddd65f1 through 68adc4526 (PR #5)                                                  | Retained                                |
| Login recovery, QR-expired message, guild cache/concurrency, REST error codes                    | Omar Barazanji, ditto-desktop e83990a02, 36492a649, 37f0d18de, ae627fbde (PR #30)                                  | Retained                                |
| `message.receipt` / `receipt.go`                                                                 | Peyton Spencer, ditto-app dfcbf9dc                                                                                 | Retained                                |
| QR remote auth (`remoteauth.go`)                                                                 | Was adapted from mautrix-discord c62165a46109d7c824bc0b4bb067ba02ea6528f1 (GNU Affero General Public License v3.0) | Replaced by a clean-room implementation |
| Prepared-attachment upload and `sendMessage` attachment/referer/reply step                       | Was adapted from mautrix-discord in ditto-desktop 4f2e37360                                                        | Replaced by a clean-room implementation |

The clean-room behavior specification and method are in
`docs/desktop-migration/discord-sidecar-clean-room-spec.md`. The helper no
longer carries the earlier copyleft LICENSE, SPDX headers or adapted source.
Relicensing the retained Peyton- and Omar-authored code from its earlier
copyleft label to the repository license is a copyright-holder decision. The
owner directed it for DITTO-1606; Peyton's acknowledgement for his code is
requested on the PR, and DITTO-1273 / app issue #360 record the review.

Local capabilities (DITTO-1606 activation):

- Terminal: @lydell/node-pty 1.2.0-beta.15 (MIT, Simon Lydell) and its
  platform prebuild. A native addon, so packaging copies it unpacked beside the
  ASAR with its LICENSE instead of bundling it.
- Google Messages is not part of the desktop build. Its only bridge,
  ditto-assistant/google-messages-bridge, is AGPL-3.0-only through mautrix
  libgm and no permissive protocol library exists (owner decision 2026-10-29).
  Packaging refuses a stale `ditto-google-messages-bridge` binary.
- Memory engine: ditto-assistant/ditto-harness (MIT, Omni Aura LLC) Node
  binding at 8785d38b4aa64f7167860132204ec60c9cfece1b (turso 0.8.3), built only by
  `desktop:build:memory-harness`. Optional at runtime.
- Grok: the official xAI Grok Build CLI is bundled only when
  `@xai-official/grok` or `DITTO_GROK_BINARY` is present. ditto-app does not
  add that dependency; shipping a third-party proprietary binary belongs to
  the DITTO-1273 distribution review.
- Ditto Code (Pi): @earendil-works/pi-coding-agent 1.0.0 (MIT) and typebox
  (MIT) are already app dependencies. Development runs use them from
  node_modules; the private package does not include the Pi runtime yet.
- Ditto CLI: @heyditto/cli (MIT, Ditto AI), pinned to an exact version in
  package.json. Remote Control, Teleport and Ditto-started coding sessions run
  it on Desktop's Electron (`ELECTRON_RUN_AS_NODE=1`), never a `heyditto` from
  PATH. Packaging copies the package and its production dependency closure
  (dependencies, installed optional dependencies and peers;
  `scripts/desktop-heyditto-cli.mjs`) under the app's `node_modules`, unpacked
  beside the ASAR, with each package's notice under
  `channel-sidecars/licenses/heyditto-cli/`. The closure is MIT, ISC,
  Apache-2.0 (@polkadot, @substrate/ss58-registry), BSD-2/3-Clause,
  BlueOak-1.0.0 (tar and its minipass family) and 0BSD (tslib); its optional
  @lydell/node-pty is the same addon the terminal ships.
- OmniSynth tools are a port of Omar Barazanji's ditto-desktop PR #29
  (d734e95d), MIT with the rest of that fork. OmniSynth itself is a separate
  app (omniaura/omnisynth); nothing from it is bundled.

- Computer Use: `native-src/computer-use` holds Ditto's own Swift launcher and
  accessibility helper from ditto-desktop d30f753, plus the engine host
  (`engine-host.swift`). The engine is the separate cua-driver 0.87.0 universal
  binary (trycua/cua, Cua AI, Inc., MIT; `ENGINE-LICENSE`), fetched only by
  `build-computer-sidecar.mjs --with-engine` and verified against a pinned
  SHA-256. The host is launched as its own app for its own TCC identity and
  runs the engine as a child process, not linked. The engine starts with
  `engine-policy.yaml`, which refuses every call that would move the real mouse
  pointer. Its telemetry and update checks are off. Never bundle its optional
  perception extension: it includes AGPL code. Builds are unsigned or ad-hoc signed only; signing,
  notarization and entitlements are owner-gated release steps.

Native helpers communicate over versioned stdio; the app does not import their
Go code into the renderer or Electron modules. Packaging retains helper and
dependency notices alongside the local executables. These architecture facts
alone do not settle distribution policy; DITTO-1273 and app issue #360 remain
the owner/reviewer gate before final landing or distribution.
