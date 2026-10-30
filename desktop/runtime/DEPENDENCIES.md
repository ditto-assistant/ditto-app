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
  discordgo dependency at 8051e14a447170269a615268c4d83b55e6fcf2fe is
  BSD-3-Clause, gorilla/websocket is BSD-2-Clause and go-keyring is MIT; their
  texts are in the helper's `THIRD_PARTY_LICENSES/`. See the native source NOTICE.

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

Native helpers communicate over versioned stdio; the app does not import their
Go code into the renderer or Electron modules. Packaging retains helper and
dependency notices alongside the local executables. These architecture facts
alone do not settle distribution policy; DITTO-1273 and app issue #360 remain
the owner/reviewer gate before final landing or distribution.
