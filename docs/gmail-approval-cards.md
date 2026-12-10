# Gmail Approval Cards, Drafts, and Send Flows

Connected Gmail outbound actions render as structured email review cards in
`ComposioActionApprovalCard` (`src/components/chat-message/ComposioActionApprovalCard.tsx`)
and `EmailSendApproval` (`src/components/chat-message/EmailSendApproval.tsx`).

## Supported Gmail tools

| Tool slug               | Review fields                                                                                                                                 | Edit flow                                                                                                                                                                                                 | Feature flag                            |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `GMAIL_SEND_EMAIL`      | From, To, Cc, Bcc, Subject, Body                                                                                                              | Edit in place; clicking **Send** submits `POST .../approve` with `{ edits }` and sends once                                                                                                               | Always on                               |
| `GMAIL_REPLY_TO_THREAD` | From, To, Cc, Bcc, Body, thread reply indicator                                                                                               | Edit in place; clicking **Send** submits `POST .../approve` with `{ edits }` and sends once                                                                                                               | Always on                               |
| `GMAIL_SEND_DRAFT`      | From, To, Cc, Bcc, Subject, Body fetched via `GMAIL_GET_DRAFT` (`format: "full"`), plus **Draft ID** inside a collapsible **Details** section | Two-step edit-before-send: editing shows **Save draft** (`POST .../edit-draft` -> `GMAIL_UPDATE_DRAFT`) and disables **Send** until saved. Saving never sends; approving **Send** stays a separate action | `gmail_send_draft_review` (default OFF) |

## Safety invariants for `GMAIL_SEND_DRAFT`

1. **Feature flag default OFF:** When `gmail_send_draft_review` is disabled,
   `GMAIL_SEND_DRAFT` falls back to the generic approval card and `edit-draft`
   returns `403`. `GMAIL_SEND_EMAIL` and `GMAIL_REPLY_TO_THREAD` are unaffected.
2. **Fail-closed on draft fetch failure:** If `GMAIL_GET_DRAFT` fails or returns
   an unreadable payload, the server returns `presentation.draftFetchFailed: true`
   and `editable: false`. The card displays an error banner with **Check again**
   and **Don't send**, and does not offer **Send** or **Approve** for an
   unreviewed draft. `POST .../approve` also enforces this check server-side
   (`approval_draft_unavailable`).
3. **Editing never sends:** Modifying To, Cc, Bcc, Subject, or Body on a
   `GMAIL_SEND_DRAFT` card disables **Send** (and blocks Cmd/Ctrl+Enter send)
   until the user clicks **Save draft**. **Save draft** calls
   `POST /api/v2/users/{user_id}/composio/actions/{proposal_id}/edit-draft`,
   which updates the existing Gmail draft via `GMAIL_UPDATE_DRAFT` (preserving
   existing attachments and thread association) and leaves the proposal
   `pending`. Inline `edits` sent directly to `POST .../approve` are refused
   (`approval_draft_edit_required`).
4. **Only the reviewed version is sent:** The presentation carries
   `draftVersion`, a fingerprint of the draft content the card shows. **Send**
   submits `POST .../approve` with `{ draftVersion }`, and the server re-fetches
   the draft and refuses with `approval_draft_changed` if it no longer matches,
   for example after an agent's `GMAIL_UPDATE_DRAFT` or an edit in Gmail. The
   card then refetches, shows the new content, and says "This draft changed
   since you opened it. Review it again before sending." Nothing is sent until
   the person approves the version on screen.
5. **Post-send durability:** When `GMAIL_SEND_DRAFT` is approved and completes,
   Gmail deletes the draft. The backend stores a reviewed `sent_fields` snapshot
   in the proposal result so sent receipts and reloaded history cards continue
   to display the sent recipients, subject, and body.
