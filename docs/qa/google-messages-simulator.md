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

## Trip planner acceptance check

Use the backend branch containing the trip-planner fixture. Include this
roster in the preview PR body before deploying.

```html
<!-- preview-accounts
{"accounts":[{"handle":"trip-planner","firstName":"Maya","planTier":"hero","features":["google_messages","chat_recipient_resolution","google_messages_contact_dedupe"],"connections":["gmail"],"memories":{"seed":1,"count":1}},{"handle":"friend","planTier":"free"}]}
-->
```

Verify the memory has the companion, preferred one-to-one conversation and
Friday plan. It must not contain the corrected class time. The simulated
Gmail confirmation is the only source of that correction. The relay supplies
a neutral conversation history. Keep all of this out of the spoken request.

Use a test Desktop profile bound to the preview, with the simulated phone as
the only connected Google Messages account. An ordinary web simulator blocks
the microphone. Real speech and chat providers may bill, so a relay test
alone does not establish transcription or model quality.

1. In normal main chat choose **Dictate message**. Say only “make a page
   about the oaxaca trip and send it to my friend”. Choose **Stop recording**,
   check the transcript and choose **Send message**. Record an incorrect
   transcript as a failed run. Do not correct it and count it as a pass.
2. Check the saved HTML page in Ditto. Verify the Friday market and hot
   chocolate, the Saturday class at 10:30 AM, and the Sunday plaza plan.
   Reject invented bookings, private identifiers, source emails or booking
   codes. Check that the illustration, type and plan fit at phone width.
3. Inspect **Create an unlisted page link?** and **Page preview**. Verify
   Theo, Google Messages, the access explanation and the proposed message.
   **Cancel** must leave the page private. If a new test account has no
   handle, choose a unique disposable **Ditto handle** and select **Claim
   handle** in the approval. This creates a public handle that can be changed
   after 30 days. Check that the page is still private and the outbox is
   empty. Existing handles skip this step. Choose **Create link** to create
   an unlisted copy. Confirm that this action alone sends nothing.
4. Confirm the separate Google Messages draft names Theo and includes the
   correct text. Open **Preview page**. Choose **Send** only with the
   simulator active. Verify one captured entry on the expected DM. A
   simulated receipt cannot establish SMS or RCS delivery.
5. Open the captured URL signed out on a phone-sized viewport. In Ditto,
   open the page in **Files**, then choose **Share** and **Private**. Check
   the same link in a fresh signed-out context. It must no longer display
   the page. Repeat revocation while the draft is pending and check that no
   message reaches the outbox.

With an ambiguous contact, expect one inline question before creating a
link. With a disconnected phone, expect no fallback to another conversation
or service. Never approve an uncertain retry as a new operation.
