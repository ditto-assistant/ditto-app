# Catch up in Main chat

With away_digest enabled, each new summary is a short list. The headline counts what still needs you. Each row says who it is from and what it is about, and has one button:

- **Reply** opens a box in the row with a draft in your voice (respond_as_v2). Edit it and tap Send. Nothing is sent before that. Without a draft the box is empty. Paste images and they go in the same message; they are not kept if the page reloads. Open chat goes to the original conversation.
- **Reply** on an email (away_digest_email) works the same way, without images. The row shows the subject and the newest email, and names the address the answer goes to. Open in Gmail goes to the thread.
- **Review** opens the live approval card in the row. Approving and rejecting happen only there.
- **View job** opens a job that failed.

The first five rows show, with replies first, then emails, approvals and failed jobs. "Show more" opens the rest. Workflow results, finished jobs and messages your agents sent are quiet lines below.

"Emails you haven’t sent" lists drafts from Gmail. Review shows the whole draft and who it goes to, and Send sends it as Gmail has it. These are not in the headline count, because nobody is waiting for them.

The saved pair holds only references. `AwayReplyRow`, `AwayMailRow` and `AwayApprovalRow` load what a row says from the conversation, Gmail and the approval, so a row that was handled somewhere else drops out of the count.

Swipe a row left to dismiss it, or right to snooze it and pick when it comes back: in three hours, tomorrow morning or the Monday after. The quiet lines can be swiped too. Nothing else can be done with a swipe, and an open row does not move. Every row also has both as buttons: icons at desktop width, words in an open row on a phone, and labels for a screen reader on a closed one.

Dismiss hides one item in this summary only. A snoozed row comes back in this list when its time is over, or in the next summary (backend `docs/away-actions.md`). Undo brings either back until the chat reloads. The list has no close button: once everything is handled it says you are caught up. A list dismissed in an older version shows Show summary. Text-only snapshots keep their text and can be hidden and shown.

For browser QA run bun run simulator and visit /chat?awayDigest=actions. Reply to one person, approve one request, dismiss another, snooze a third and reload. Every outcome should still be there, and the dismissed and snoozed rows should be gone. Simulator state lasts for the tab. After bun run build:simulator, `node scripts/tests/away-list.mjs` checks the same path at desktop and phone width, and swipes with a real touch.
