## Problem

During a live accessibility-oriented pass with browser automation, the chat transcript exposed many repeated controls with generic labels (for example, multiple "Copy message" and "More actions" buttons) and limited context for which message/group each control belongs to.

This is likely confusing for screen-reader users because control names are repeated across the log and there is no strong per-message-pair semantic anchor.

## Why this matters

- Repeated unlabeled/under-labeled controls make rotor/landmark navigation harder.
- Users can lose context about which assistant response or user prompt a button targets.
- Chat UIs are inherently repetitive; each repeated control needs unique, contextual naming.

## Proposal

1. Introduce a semantic "message pair" container in the transcript (user prompt + assistant response).
2. Add an accessible title for each pair and bind it to the group via `aria-labelledby`.
3. Use contextual accessible names for per-message controls, e.g.:
   - "Copy user message in pair: [Pair Title]"
   - "More actions for assistant message in pair: [Pair Title]"
4. Ensure each message log entry includes clear role labeling (user vs assistant).

## Data dependency

Pair titles can come from backend conversation APIs (and ultimately agentic-pipelines summaries/titles), so frontend naming is deterministic and not generated ad hoc.

## Acceptance criteria

- Message pair wrapper has stable semantic structure and label association.
- Repeated action buttons expose unique, contextual accessible names.
- Screen-reader linear navigation can identify message role and pair context.
- No visual regressions in chat feed desktop/mobile.

## Related follow-up

- Backend issue: include message pair title fields in conversations endpoint payload.
- Agentic-pipelines issue: produce/store stable pair-level summary/title metadata.
