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
