# Creative Studio task study (DITTO-429)

This simulator-only prototype is available at `/studio-prototype` when running
`bun run simulator`. It explores where Studio belongs beside Chats, Code and
Library, and whether four distinct workbenches help people understand what
they can make. It is not a production destination. Drafts and text revisions
stay in browser `localStorage`; no canonical artifact, graph permission,
provider job or export is created.

## Tasks to observe

Ask a participant to attempt each task without explaining the navigation:

1. Start an image from a visual reference. Save a second direction, compare it
   with the first, and decide which version to keep.
2. Plan a 15-second video from a brief. Split it into shots, then return to a
   particular shot for a revision.
3. Write a short narration in two takes. Listen to one take, revise its words,
   and find the earlier wording.
4. Draft a one-page document. Change the opening, save a revision, leave Studio,
   reload, and return to the draft.

Then ask each participant where they would expect to find a finished output,
whether the label **Studio** or **Create** better predicts these tasks, and
whether they expected to begin from chat or from a Library asset.

Record: first destination chosen; time to find the right workbench; task steps
and hesitations; whether they understand the draft/revision distinction; what
they expect "Preview" and "Export" to do; and their wording for Studio/Create.
Compare these observations with the current Library plus chat path using the
same four tasks. Do not score a simulated preview as a completed deliverable.

## What this prototype cannot establish

- The image and video panels show text concepts, not generated pixels or a
  playable clip. Audio uses the device's speech synthesis, not a saved voice
  file. The document panel is a text preview, not the production editor.
- It does not prove upload/Library round trips, canonical identity, graph
  authorization, durable jobs, conflict resolution, billing, or export quality.
- A local reload check only tests the simulator browser's draft storage. It
  does not satisfy the epic's account-scoped, cross-device or server recovery
  criteria.

Before shipping a real Studio destination, use the existing document editor
and artifact identity, resolve provider access for video/audio, and verify all
four create → revise → export paths with real outputs and the epic's fault
cases.

## Local integration session

The owner of the shared Ditto server should schedule this after releasing port 3000. From a checkout containing the prototype commit, run
`bun run simulator --host localhost --port 3000 --strictPort`, then open exactly
`http://localhost:3000/studio-prototype`. Keep the non-simulator app and
simulator checks distinct: the route is gated by `VITE_SIMULATOR` and is not a
normal app destination.

1. Confirm the serving checkout and commit, the browser origin, and that the
   page says **Studio study** and **Simulator prototype · local drafts only**.
2. On desktop and a 390px mobile viewport, complete the four tasks above.
   Check keyboard reachability, focus order, readable labels, and horizontal
   overflow. Record the first destination chosen and each task's steps/time.
3. Save two revisions for each medium, select an older one, compare it, restore
   it explicitly, navigate away, reload, and reopen the local draft. Verify
   the current edit is not replaced merely by selecting a revision.
4. Check image/video concept panels, browser voice playback, document text
   preview, and the export explanation. Record that none is a generated or
   downloadable artifact. Check console errors and missing browser voice
   support. Test malformed prototype storage without letting it crash the UI.
5. Run the same tasks in the normal Ditto Library + chat path at
   `http://localhost:3000/` after the owner restores that server. Compare
   navigation comprehension and task success, then ask participants about the
   Studio/Create label and where they expect finished outputs.

This session can establish prototype interaction and task comprehension. The
epic's real media, canonical Library identity, auth scope, jobs, exports, and
failure recovery require separate app/backend implementation and acceptance.
