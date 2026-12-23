import { createSignal, flush } from "solid-js"
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { SendPresentation } from "@/api/sendPresentation"
import type { EmailDraft } from "@/lib/sendEdit"
import { EmailSendApproval } from "./EmailSendApproval"

// Gmail send-draft review: an edit to a field a refetch made read-only is
// hidden by the card, so it must not block Send or offer a Save draft that
// would save nothing.
const draftPresentation = (editableFields: string[]): SendPresentation => ({
  kind: "email_send",
  provider: "gmail",
  sender: "me@example.com",
  to: ["sam@example.com"],
  subject: "Plans",
  body: "Hi Sam",
  bodyFormat: "text",
  hasSubject: true,
  toRequired: true,
  draftId: "r-draft-1",
  editBeforeSend: true,
  editable: true,
  editableFields,
})

afterEach(() => cleanup())

describe("Gmail send-draft edited state", () => {
  it("ignores a hidden edit once a refetch narrows the editable fields", () => {
    const [p, setP] = createSignal<SendPresentation | undefined>(
      draftPresentation(["to", "cc", "bcc", "subject", "body"])
    )
    const [d, setD] = createSignal<EmailDraft>({ subject: "Edited plans" })
    const onSaveDraft = vi.fn()
    render(() => (
      <EmailSendApproval
        approvalId="draft-1"
        state={() => "pending"}
        presentation={p}
        draft={d}
        setDraft={setD}
        decisionError={() => ""}
        outcome={() => "sent"}
        onSend={() => {}}
        onSaveDraft={onSaveDraft}
        savingDraft={() => false}
        onDiscard={() => {}}
        onReload={() => {}}
        setStatusRef={() => {}}
      />
    ))

    // An editable, unsaved subject edit blocks Send and offers Save draft.
    expect(screen.getByRole("button", { name: /^send$/i })).toBeDisabled()
    expect(screen.getByRole("button", { name: /save draft/i })).toBeEnabled()

    // The server now allows only the body to change; the subject edit stays in
    // the session draft but no longer counts.
    setP(draftPresentation(["body"]))
    flush()
    expect(screen.getByRole("button", { name: /^send$/i })).toBeEnabled()
    const save = screen.queryByRole("button", { name: /save draft/i })
    if (save) expect(save).toBeDisabled()
    expect(d().subject).toBe("Edited plans")
    expect(onSaveDraft).not.toHaveBeenCalled()
  })
})
