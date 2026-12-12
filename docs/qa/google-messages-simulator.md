# Google Messages on a test Desktop relay

The fixture runs the Desktop channel relay, Google Messages adapter, temporary
SQLite cache and send claims. An in-memory phone accepts text only. The fixture
cannot pair, start a bridge, use a keychain, download attachments or send SMS
or RCS. Its receipt confirms a simulated handoff. It tells us nothing about
delivery on a real phone.

## Offline checks

On Boat in the app checkout with its locked dependencies installed, run

```sh
node --test desktop/runtime/tests/google-messages-simulator.node-test.cjs
```

For another scenario, import `googleMessagesSimulator` from
`desktop/runtime/tests/fixtures/google-messages.cjs`. Supply `threads` with
`threadId`, `threadName` and `threadKind` (`dm` or `group`) and an `onFrame`
callback. Pass the Desktop RPC frame to `handle` and inspect `state.outbox`.
Always await `close()` in cleanup. The default contacts are Theo and an
unrelated book club. The thread has one neutral message. Travel preferences
and booking changes must come from the independent memory and email fixtures.

## Main chat on a paired PR preview

Use only a branch-pinned preview with the reserved, minted `trip-planner`
account. Verify that the deployed API matches the expected SHA. Keep the
Desktop fixture on Boat and the authenticated WebSocket on the workstation.

1. Push the app with the Boat helper, run `bun install --frozen-lockfile` on
   that sandbox and note its ID and absolute `/home/user/ws/…` path.
2. From the app checkout on the workstation, pipe the minted account's
   Firebase ID token directly from the sign-in helper into this command.
   Never put the token in arguments, environment, files or logs.

   ```sh
   node desktop/runtime/tests/google-messages-preview.cjs "$PR" "$BOAT_ID" "$BOAT_WS" paired
   ```

3. Wait for the simulated account count to reach one. Use normal main chat
   on that same preview account. Inspect the actual recipient, access scope
   and text before approving. The helper supplies no agent replies or approvals.
4. On simulated dispatch the helper prints a private local path under
   `.tmp/simulated-message-*/message.json`. Inspect the thread and open the
   exact link from `text` in a signed-out mobile browser. Verify revocation
   there after the owner removes access. Keep the link and capture private.
5. Stop with Ctrl+C, remove the private capture and clean up only this Boat
   workspace. Each launch starts with empty send claims. Test retries during
   the same launch.

Replace `paired` with `ambiguous` for a second direct match, `unpaired` for
no phone, `revoked` for a denied machine grant or `unavailable` for a bridge
startup failure. `queued` returns a queue acknowledgement with no recipient
entry. `lost-receipt` records an entry before dropping the response. A
repeat of the same operation must never create another entry.
