import { createSignal, flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { SendPresentation } from "@/api/sendPresentation"
import type { EmailDraft } from "@/lib/sendEdit"
import { EmailSendApproval } from "./EmailSendApproval"

// App local review R2 F7 and the canonical-body claims: what Send forwards
// is what the card shows.
const presentation = (body: string): SendPresentation => ({
  kind: "email_send",
  provider: "gmail",
  sender: "me@example.com",
  to: ["sam@example.com"],
  subject: "Plans",
  body,
  bodyFormat: "html",
  hasSubject: true,
  editable: true,
  editableFields: ["to", "cc", "bcc", "subject", "body"],
})

function mount(initial: SendPresentation, draft: EmailDraft) {
  const [p, setP] = createSignal<SendPresentation | undefined>(initial)
  const [d, setD] = createSignal<EmailDraft>(draft)
  const onSend = vi.fn()
  render(() => (
    <EmailSendApproval
      approvalId="a1"
      state={() => "pending"}
      presentation={p}
      draft={d}
      setDraft={setD}
      decisionError={() => ""}
      outcome={() => "sent"}
      onSend={onSend}
      onDiscard={() => {}}
      onReload={() => {}}
      setStatusRef={() => {}}
    />
  ))
  return { setP, onSend }
}

afterEach(() => cleanup())

describe("the body Send forwards", () => {
  it("drops a hidden body edit once a refetch makes the body read-only (F7)", () => {
    const { setP, onSend } = mount(presentation("<p>Hi Sam</p>"), {
      body: "<p>Hi Sam, edited</p>",
      cc: ["c@example.com"],
    })
    setP(presentation('<p>Hi Sam</p><img src="https://x.invalid/a.png">'))
    flush()
    expect(
      screen.getByText(/images or formatting that can't be edited here/)
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }))
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(onSend.mock.calls[0][0]).toEqual({ cc: ["c@example.com"] })
  })

  it("sends no body when the edit is back to the original's canonical form", () => {
    // The browser writes <P> as <p>: equivalent, not an edit.
    const { onSend } = mount(presentation("<P>Hi Sam</P>"), {
      body: "<p>Hi Sam</p>",
    })
    expect(screen.queryByRole("button", { name: "Undo changes" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }))
    expect(onSend.mock.calls[0][0]).toEqual({})
  })

  it("still sends a real body edit", () => {
    const { onSend } = mount(presentation("<p>Hi Sam</p>"), {
      body: "<p>Hi Sam, edited</p>",
    })
    fireEvent.click(screen.getByRole("button", { name: /^send$/i }))
    expect(onSend.mock.calls[0][0]).toEqual({ body: "<p>Hi Sam, edited</p>" })
  })
})

describe("emailSendConfirmed", () => {
  it("accepts either id, and a blank one never hides the other", async () => {
    const { emailSendConfirmed } = await import("./EmailSendApproval")
    expect(emailSendConfirmed({ id: "", messageId: "m1" })).toBe(true)
    expect(emailSendConfirmed({ data: { id: "  ", messageId: "m2" } })).toBe(
      true
    )
    expect(emailSendConfirmed({ id: "", messageId: "" })).toBe(false)
    expect(emailSendConfirmed({ status_code: 202 })).toBe(false)
  })
})
