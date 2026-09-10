# 2026-09-05 — QA notes: harness session titles via a preview backend

Companion to backend PR [#2432](https://github.com/ditto-assistant/backend/pull/2432)
("adopt the harness's own session title"). This PR exists to link that backend
branch to a preview through the `[backend:<branch>]` title marker and to record
how the change was verified end to end; it carries no product code.

## What the backend change does

Claude Code and Codex each ask the model to title a session right after its
first user turn, through the same inference endpoint as the turn itself. The
gateway already classified that request (`KindTitle`) but let the answer go by
and later paid Ditto's own titler for a second, different name. Now the session
thread takes the harness's `{"title": …}` verbatim, while its title is still a
placeholder. A rename made in Ditto is never overwritten.

## How it was verified against the preview

1. This PR's preview API (`https://pr-<N>-api.heyditto.ai`) was built from the
   linked backend branch; the recorded backend SHA was checked against the PR.
2. A fresh coding session was opened against that API with an existing endpoint
   key (`ANTHROPIC_BASE_URL` pointed at the preview, a new `X-Ditto-Session-Id`).
3. The harness's title request went through the preview gateway and the session
   thread was renamed to the harness's title, not to a placeholder and not to a
   Ditto-titler name.

Results are recorded in the PR conversation.
