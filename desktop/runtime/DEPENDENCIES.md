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
- Discord is a separate executable. The active source is AGPL-3.0-only, with
  its original LICENSE, NOTICE, SPDX headers and upstream attribution retained.
  Its Beeper discordgo dependency at 8051e14a447170269a615268c4d83b55e6fcf2fe is
  BSD-3-Clause; the AGPL adaptation attribution is to mautrix-discord at
  c62165a46109d7c824bc0b4bb067ba02ea6528f1. See the native source NOTICE.

Local capabilities (DITTO-1606 activation):

- Terminal: @lydell/node-pty 1.2.0-beta.15 (MIT, Simon Lydell) and its
  platform prebuild. A native addon, so packaging copies it unpacked beside the
  ASAR with its LICENSE instead of bundling it.
- Google Messages: ditto-assistant/google-messages-bridge (AGPL-3.0-only) at
  b54fea6374c65b8d06efbdf7139ea92761046a37, the merge of bridge#4. A separate
  executable built only by `desktop:build:google-messages`; that step copies
  its LICENSE, NOTICE, SOURCE.txt and a source archive into the packaged
  licenses folder. The app talks to it over a loopback HTTP port with a
  per-launch token, never by linking its code.
- Memory engine: ditto-assistant/ditto-harness (MIT, Omni Aura LLC) Node
  binding at b2c647b6e061ba415c9846fd2fafa5cb34cf3d98, built only by
  `desktop:build:memory-harness`. Optional at runtime.
- Grok: the official xAI Grok Build CLI is bundled only when
  `@xai-official/grok` or `DITTO_GROK_BINARY` is present. ditto-app does not
  add that dependency; shipping a third-party proprietary binary belongs to
  the DITTO-1273 distribution review.
- Ditto Code (Pi): @earendil-works/pi-coding-agent 1.0.0 (MIT) and typebox
  (MIT) are already app dependencies. Development runs use them from
  node_modules; the private package does not include the Pi runtime yet.
- OmniSynth tools are a port of Omar Barazanji's ditto-desktop PR #29
  (d734e95d), MIT with the rest of that fork. OmniSynth itself is a separate
  app (omniaura/omnisynth); nothing from it is bundled.

The top-level desktop `native/discord-sidecar/LICENSE` MIT copy was introduced
by Peyton Spencer in 1e10c5e3cf1746c5befc33d8ae7daec872c1b41f (PR #5,
August 30). The active `apps/desktop/native/local-channels/discord-sidecar`
AGPL copy was introduced by 660793bf1439226b6ab3b8d5c3cc564aaebbecfa (PR #30,
October 16). The migration follows the active build source and preserves both
lineage records. The older MIT file is not permission to relabel the active code.

Native helpers communicate over versioned stdio; the app does not import their
Go code into the renderer or Electron modules. Packaging retains helper and
dependency notices alongside the local executables. These architecture facts
alone do not settle the policy question. DITTO-1273 and app issue #360 remain
the owner/reviewer licensing gate before final landing or distribution. Private
draft work and fixture tests continue while that policy is resolved.
