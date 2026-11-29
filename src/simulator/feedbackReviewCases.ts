/** One source of truth for the simulator API and local capture/replay pages.
 * These are named presentation scenarios, not a claim about every payload. */
const cases = [
  [
    "whatsapp-approval",
    "WhatsApp reply approval",
    "permissions",
    "Synthetic send; slow background refresh after a confirmed response.",
  ],
  [
    "whatsapp-uncertain",
    "WhatsApp delivery uncertain",
    "permissions",
    "Synthetic uncertain receipt; never claims delivery or resends.",
  ],
  [
    "telegram-approval",
    "Telegram draft to Saved Messages",
    "permissions",
    "Synthetic editable Telegram draft; Send echoes the edited text with a confirmed receipt.",
  ],
  [
    "telegram-contact",
    "Telegram draft to a contact",
    "permissions",
    "Synthetic editable Telegram draft to a named sample contact.",
  ],
  [
    "telegram-reply",
    "Telegram reply with a file",
    "permissions",
    "Synthetic reply carrying one attachment; its text is the file's caption, capped at 1024 characters.",
  ],
  [
    "telegram-unknown",
    "Telegram draft, recipient not confirmed",
    "permissions",
    "Synthetic draft whose destination the server could not name; Send stays off.",
  ],
  [
    "telegram-long-name",
    "Telegram draft to a long-named chat",
    "permissions",
    "Synthetic draft to a chat whose long name wraps instead of truncating.",
  ],
  [
    "telegram-review-changed",
    "Telegram edit refused, draft kept",
    "permissions",
    "Synthetic: Send with an edit answers 409 approval_edit_review_changed; the row stays pending and nothing is sent.",
  ],
  [
    "telegram-uncertain",
    "Telegram delivery uncertain",
    "permissions",
    "Synthetic uncertain Telegram receipt; never claims the message was sent.",
  ],
  [
    "send-whatsapp",
    "WhatsApp draft to a contact",
    "permissions",
    "Synthetic editable WhatsApp message; no routing ids shown.",
  ],
  [
    "send-slack-self",
    "Slack message to yourself",
    "permissions",
    "Synthetic personal Slack DM to self, held to Slack's byte limit.",
  ],
  [
    "send-gmail",
    "Gmail email, editable",
    "permissions",
    "Synthetic Gmail email: To/Cc/Bcc with sample contact suggestions, subject and body.",
  ],
  [
    "send-gmail-html",
    "Gmail formatted email",
    "permissions",
    "Synthetic HTML email edited in place without losing formatting.",
  ],
  [
    "send-gmail-html-images",
    "Gmail email with images",
    "permissions",
    "Synthetic HTML email with an image; body read-only, sent as drafted.",
  ],
  [
    "send-gmail-sender-unknown",
    "Gmail sender not confirmed",
    "permissions",
    "Synthetic email whose sending account is unknown; read-only with a reason.",
  ],
  [
    "send-gmail-contacts-off",
    "Gmail, contacts not set up",
    "permissions",
    "Synthetic: contact suggestions not connected; typing an address still works.",
  ],
  [
    "send-gmail-contacts-failing",
    "Gmail, contacts failing",
    "permissions",
    "Synthetic: contact suggestions fail; typing an address still works.",
  ],
  [
    "send-gmail-uncertain",
    "Gmail send not confirmed",
    "permissions",
    "Synthetic send with no Gmail receipt; never claims it was sent.",
  ],
  [
    "send-gmail-sender-changed",
    "Gmail sender changed",
    "permissions",
    "Synthetic refusal: the sending account changed; nothing sent, changes kept.",
  ],
  [
    "send-outlook",
    "Outlook email, editable",
    "permissions",
    "Synthetic connected Outlook email; Outlook's 202 is shown as accepted, not delivered.",
  ],
  [
    "send-outlook-reply",
    "Outlook reply",
    "permissions",
    "Synthetic Outlook reply: fixed recipient, Cc/Bcc and body editable, two attachments.",
  ],
  [
    "send-outlook-draft",
    "Outlook saved draft",
    "permissions",
    "Synthetic Outlook send-draft; read-only with a reason.",
  ],
  [
    "send-gmail-reply",
    "Gmail reply in thread",
    "permissions",
    "Synthetic connected Gmail thread reply with a formatted body and an attachment.",
  ],
  [
    "send-slack-channel",
    "Slack channel message",
    "permissions",
    "Synthetic connected Slack message to a named channel; Send, not Approve.",
  ],
  [
    "send-slack-blocks",
    "Slack message with blocks",
    "permissions",
    "Synthetic Slack message with block formatting; read-only, sent as drafted.",
  ],
  [
    "send-gmail-compose",
    "Connected Gmail email",
    "permissions",
    "Synthetic connected Gmail compose (GMAIL_SEND_EMAIL), the baseline Gmail path; signature hint.",
  ],
  [
    "send-gmail-alias",
    "Gmail send-as address",
    "permissions",
    "Synthetic connected Gmail email from a send-as address, through the connected account.",
  ],
  [
    "send-gmail-cc-only",
    "Connected Gmail, Cc only",
    "permissions",
    "Synthetic connected Gmail email with only a Cc recipient, which Gmail accepts.",
  ],
  [
    "send-gmail-head-style",
    "Gmail email with a style sheet",
    "permissions",
    "Synthetic full HTML document with a head style sheet; body read-only, sent as drafted.",
  ],
  [
    "send-gmail-remote-style",
    "Gmail email with remote styles",
    "permissions",
    "Synthetic HTML with a remote background and fixed positioning; preview contained, body read-only.",
  ],
  [
    "send-outlook-reply-unknown",
    "Outlook reply, recipient unknown",
    "permissions",
    "Synthetic Outlook reply whose original sender could not be read; Send stays off.",
  ],
  [
    "groupme-delivered",
    "GroupMe send delivered",
    "permissions",
    "Synthetic GroupMe send; receipt confirms delivery.",
  ],
  [
    "groupme-failed",
    "GroupMe send failed",
    "permissions",
    "Synthetic rejected GroupMe send; shows the reference and Try again.",
  ],
  [
    "groupme-uncertain",
    "GroupMe delivery uncertain",
    "permissions",
    "Synthetic uncertain GroupMe receipt; reads pending, never failed.",
  ],
  [
    "dialog-feedback-flag",
    "Report response",
    "general",
    "Production report dialog with Harmful selected; sample submission only.",
  ],
  [
    "dialog-personality-info",
    "Personality guidance",
    "general",
    "Production personality guidance in the shared drawer.",
  ],
  [
    "dialog-ai-consent-error",
    "AI permission could not be saved",
    "permissions",
    "Production AI consent details and error; no permission is changed.",
  ],
  [
    "receipt",
    "Small receipt",
    "general",
    "3 seconds; no close control or history entry.",
  ],
  [
    "card-receipt",
    "Card result receipt",
    "general",
    "Gen UI card results use the shared drawer; no separate receipt above the composer.",
  ],
  [
    "loading",
    "Operation in progress",
    "general",
    "Progress and cancellation while the operation is pending.",
  ],
  [
    "import-completed",
    "Operation completed",
    "general",
    "The same import entry after success.",
  ],
  ["success", "Success with Undo", "general", "5-second reversible receipt."],
  [
    "error",
    "Error with recovery",
    "general",
    "Failure copy and safe sample recovery actions.",
  ],
  [
    "action-pending",
    "Recovery in progress",
    "general",
    "The production action pending state, held by a local callback.",
  ],
  ["warning", "Warning", "general", "A connection needs attention."],
  [
    "update-ready",
    "Update available",
    "updates",
    "Optional update; update activation is simulated.",
  ],
  [
    "update-required",
    "Update required",
    "updates",
    "Required update without dismissal.",
  ],
  [
    "update-applying",
    "Update activating",
    "updates",
    "Real activation pending state; no reload or worker action.",
  ],
  [
    "update-error",
    "Update activation failed",
    "updates",
    "Real activation failure and retry controls.",
  ],
  [
    "update-required-applying",
    "Required update activating",
    "updates",
    "The production critical update while activation is pending; no Later or close control.",
  ],
  [
    "update-required-error",
    "Required update failed",
    "updates",
    "The production critical update failure with Retry update, without Later or close control.",
  ],
  [
    "update-completed",
    "Update installed",
    "updates",
    "Installed version with release notes.",
  ],
  [
    "history-updates",
    "Available and installed updates in history",
    "updates",
    "Both production update entries in the bell drawer: Update now and release notes.",
  ],
  [
    "history-update-applying",
    "Update activating in history",
    "updates",
    "The real update entry and disabled activation action in notification history.",
  ],
  [
    "history-update-error",
    "Update failure in history",
    "updates",
    "The real update error and retry action in notification history.",
  ],
  [
    "release-notes",
    "Release notes",
    "updates",
    "The production release-note reading drawer.",
  ],
  [
    "release-notes-loading",
    "Release notes loading",
    "updates",
    "The actual loading fallback.",
  ],
  [
    "release-notes-error",
    "Release notes failed",
    "updates",
    "First load failure with Try again.",
  ],
  [
    "release-notes-retry-error",
    "Release notes retry failed",
    "updates",
    "Repeated failure with safe Reload Ditto recovery.",
  ],
  [
    "release-notes-reloading",
    "Reloading after release-note failure",
    "updates",
    "Actual repeated-load fallback with Reloading… pending and no dismissal; no real reload.",
  ],
  [
    "release-notes-reload-error",
    "Release-note reload failed",
    "updates",
    "Actual repeated-load fallback with the update service's activation error and retry control.",
  ],
  [
    "release-notes-unavailable",
    "Release notes unavailable",
    "updates",
    "No published notes for this version.",
  ],
  [
    "approval",
    "Tool approval arrival",
    "approvals",
    "Real approval metadata and production Allow / Don't run controls.",
  ],
  [
    "approval-history",
    "Tool approval in history",
    "approvals",
    "The same live decision in the bell drawer.",
  ],
  [
    "approval-pending",
    "Allowing a tool",
    "approvals",
    "Real pending ownership disables both decision buttons.",
  ],
  [
    "approval-declining",
    "Declining a tool",
    "approvals",
    "Real decline pending label and disabled controls.",
  ],
  [
    "approval-expired",
    "Expired tool approval",
    "approvals",
    "Expired request shown without stale decision controls; sample server state.",
  ],
  [
    "approval-decided",
    "Approval decided elsewhere",
    "approvals",
    "Already-decided request shown without decision controls; sample server state.",
  ],
  [
    "approval-approved",
    "Tool approval completed",
    "approvals",
    "Production approval helper completes against a local response and shows its success receipt; no real tool executes.",
  ],
  [
    "approval-declined",
    "Tool approval declined",
    "approvals",
    "Production decline helper completes against a local response and shows that the tool was not run.",
  ],
  [
    "approval-uncertain",
    "Tool decision not confirmed",
    "approvals",
    "A simulated failed response through the production decision helper; no tool executes.",
  ],
  [
    "live-consent",
    "Live Mode feedback consent",
    "approvals",
    "Actual Live Mode consent component with sample report title and summary.",
  ],
  [
    "live-consent-tool",
    "Live Mode tool consent",
    "approvals",
    "Actual generic tool consent; callbacks only record the sample choice.",
  ],
  [
    "permission",
    "Enable native notifications",
    "permissions",
    "Actual app permission explanation; no OS permission request.",
  ],
  [
    "permission-pending",
    "Notification permission pending",
    "permissions",
    "Actual busy state with all choices disabled.",
  ],
  [
    "permission-error",
    "Notification permission failed",
    "permissions",
    "Actual permission-request failure with retry choices.",
  ],
  [
    "workflow-question",
    "Workflow question fields",
    "workflows",
    "Actual notification question: radio, numeric, and text fields.",
  ],
  [
    "workflow-validation",
    "Workflow answer validation",
    "workflows",
    "An invalid sample number exposes the production validation message.",
  ],
  [
    "workflow-pending",
    "Workflow answer sending",
    "workflows",
    "Actual mutation pending state; the local response stays held.",
  ],
  [
    "workflow-failure",
    "Workflow answer failed",
    "workflows",
    "Actual rejected mutation and classified error; the question remains unanswered.",
  ],
  [
    "confirmation",
    "Confirmation",
    "general",
    "A decision using the production confirmation provider.",
  ],
  [
    "confirmation-error",
    "Confirmation failed",
    "general",
    "A safe local callback fails; nothing is deleted.",
  ],
  [
    "confirmation-pending",
    "Confirmation pending",
    "general",
    "A safe local callback stays pending; nothing is deleted.",
  ],
  [
    "history",
    "Notification history",
    "history",
    "Durable entries in the existing bell drawer.",
  ],
  [
    "history-empty",
    "Empty notification history",
    "history",
    "The actual empty history state.",
  ],
  [
    "history-expanded",
    "Expanded error details",
    "history",
    "The actual error detail with one set of recovery actions.",
  ],
  [
    "history-pending",
    "History recovery pending",
    "history",
    "Expanded error detail while its sample recovery remains pending.",
  ],
  ["long-message", "Long message", "general", "Long copy and action wrapping."],
  [
    "queue",
    "Queued notifications",
    "general",
    "Two receipts and one warning, presented by the real queue.",
  ],
] as const

export type FeedbackReviewState = (typeof cases)[number][0]
export const feedbackReviewCases = cases.map(([id, label, group, caption]) => ({
  id,
  label,
  title: label,
  group,
  caption,
  timing: [
    "receipt",
    "card-receipt",
    "success",
    "update-ready",
    "update-completed",
  ].includes(id)
    ? caption
    : `${caption} Held for review; use Next to continue.`,
  timed: [
    "receipt",
    "card-receipt",
    "success",
    "update-ready",
    "update-completed",
  ].includes(id),
  hold: ![
    "receipt",
    "card-receipt",
    "success",
    "update-ready",
    "update-completed",
    "queue",
  ].includes(id),
  source:
    id === "card-receipt"
      ? "src/components/files/cardSurfaceState.ts"
      : id.startsWith("telegram-")
        ? "src/components/chat-message/TelegramSendApproval.tsx"
        : id.startsWith("send-gmail") || id.startsWith("send-outlook")
          ? "src/components/chat-message/EmailSendApproval.tsx"
          : id.startsWith("send-")
            ? "src/components/chat-message/TelegramSendApproval.tsx"
            : id === "dialog-feedback-flag"
              ? "src/components/chat-message/FeedbackFlagDialog.tsx"
              : id === "dialog-personality-info"
                ? "src/components/PersonalityInfoDialog.tsx"
                : id === "dialog-ai-consent-error"
                  ? "src/components/AIDataConsentDialog.tsx"
                  : group === "permissions"
                    ? "src/components/NativeNotificationPermissionPrompt.tsx"
                    : group === "workflows"
                      ? "src/components/workflows/NotificationRunQuestion.tsx"
                      : id.startsWith("live-consent")
                        ? "src/components/LiveModeApprovalDialog.tsx"
                        : group === "approvals"
                          ? "src/components/notifications/NotificationsPanel.tsx"
                          : group === "updates"
                            ? "src/components/UpdateNotification.tsx"
                            : "src/simulator/feedbackReview.ts",
}))
export const feedbackReviewStates = feedbackReviewCases.map((state) => state.id)
