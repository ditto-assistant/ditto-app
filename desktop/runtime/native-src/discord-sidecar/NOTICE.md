# Ditto Discord sidecar notices

This independently executable local sidecar is part of Ditto Desktop and is
licensed under the repository's license (see the top-level `LICENSE`). It
communicates with the desktop application through a versioned JSON-lines
stdio protocol.

Peyton Spencer wrote the sidecar in ditto-assistant/ditto-desktop (first
commit `c6ddd65f1`, August 2026); Omar Barazanji extended it there (login
recovery, the Discord directory cache, error classification), and Peyton added
the `message.receipt` reconciliation in this repository. That code is retained.

The QR remote-auth login (`remoteauth.go`) and the prepared-attachment upload
(`uploadAttachments` / `putAttachment` and the attachment step of
`sendMessage` in `main.go`) were reimplemented for Ditto by a clean-room
process from the behavior specification in
`docs/desktop-migration/discord-sidecar-clean-room-spec.md`, replacing an
earlier copyleft adaptation of `mautrix-discord` (lineage in
`desktop/runtime/DEPENDENCIES.md`). No `mautrix-discord`
source is included.

Third-party Go modules, with their license texts in `THIRD_PARTY_LICENSES/`:

- Beeper's fork of `discordgo`, BSD-3-Clause. The module imports
  `github.com/bwmarrin/discordgo` and pins the fork with a `replace` directive
  because the fork keeps the upstream module path. The pinned fork commit is
  `254c365ffed5`.
- `github.com/gorilla/websocket`, BSD-2-Clause.
- `github.com/imroc/req/v3`, MIT.
- `github.com/refraction-networking/utls`, BSD-3-Clause.
- `github.com/zalando/go-keyring`, MIT.

Additional direct/indirect modules (`google/uuid` BSD-3-Clause,
`andybalholm/brotli` MIT, `klauspost/compress` BSD-3-Clause/Apache-2.0,
`coder/websocket` ISC, `danieljoos/wincred` MIT, `godbus/dbus` BSD-2-Clause,
`golang.org/x/net` and `golang.org/x/sys` BSD-3-Clause) carry their own license
files in their module sources.

This component uses undocumented Discord client behavior. It is not endorsed
by Discord and may stop working or expose the connected Discord account to
enforcement under Discord's terms. It must remain opt-in and must never send a
message without a concrete user action.
