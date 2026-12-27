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

describe("missing presentation fallback", () => {
  it("shows an explicit fallback message when pending with no presentation", () => {
    render(() => (
      <EmailSendApproval
        approvalId="a-missing"
        state={() => "pending"}
        presentation={() => undefined}
        provider="gmail"
        draft={() => ({})}
        setDraft={() => {}}
        decisionError={() => ""}
        outcome={() => "uncertain"}
        onSend={() => {}}
        onDiscard={() => {}}
        onReload={() => {}}
        setStatusRef={() => {}}
      />
    ))
    expect(screen.getByText("Couldn't load this draft.")).toBeVisible()
    expect(screen.getByRole("button", { name: /^send$/i })).toBeDisabled()
  })
})

describe("chat status sent receipt", () => {
  it("shows Gmail reply sent receipt status when confirmed sent", () => {
    const { container } = render(() => (
      <EmailSendApproval
        approvalId="a-sent"
        state={() => "applied"}
        presentation={() => ({
          ...presentation("<p>Sounds good</p>"),
          isReply: true,
        })}
        draft={() => ({})}
        setDraft={() => {}}
        decisionError={() => ""}
        outcome={() => "sent"}
        onSend={() => {}}
        onDiscard={() => {}}
        onReload={() => {}}
        setStatusRef={() => {}}
      />
    ))
    const receipt = container.querySelector('[data-email-sent-receipt="true"]')
    expect(receipt).not.toBeNull()
    // A sent card starts collapsed; its receipt is one tap away.
    fireEvent.click(screen.getByRole("button", { name: /show details/i }))
    flush()
    expect(screen.getByText("Gmail reply")).toBeInTheDocument()
    expect(screen.getByText("Sent from me@example.com")).toBeInTheDocument()
    expect(screen.getByText("To sam@example.com")).toBeInTheDocument()
    const separator = screen.getByText("·")
    expect(separator).not.toHaveAttribute("aria-hidden", "true")
  })

  it("uses neutral Recipients copy in chat status when Cc or Bcc is present", () => {
    render(() => (
      <EmailSendApproval
        approvalId="a-sent-cc"
        state={() => "applied"}
        presentation={() => ({
          ...presentation("<p>Sounds good</p>"),
          to: [],
          cc: ["cc@example.com"],
        })}
        draft={() => ({})}
        setDraft={() => {}}
        decisionError={() => ""}
        outcome={() => "sent"}
        onSend={() => {}}
        onDiscard={() => {}}
        onReload={() => {}}
        setStatusRef={() => {}}
      />
    ))
    expect(screen.getByText("Sent from me@example.com")).toBeInTheDocument()
    expect(screen.getByText("Recipients: cc@example.com")).toBeInTheDocument()
  })

  it.each([
    ["rejected", "sent"],
    ["failed", "uncertain"],
    ["expired", "uncertain"],
    ["applied", "uncertain"],
    ["applied", "accepted"],
  ] as const)(
    "omits sent receipt status for state=%s outcome=%s",
    (cardState, cardOutcome) => {
      const { container } = render(() => (
        <EmailSendApproval
          approvalId={`a-${cardState}-${cardOutcome}`}
          state={() => cardState}
          presentation={() => ({
            ...presentation("<p>Sounds good</p>"),
            provider: cardOutcome === "accepted" ? "outlook" : "gmail",
            isReply: true,
          })}
          draft={() => ({})}
          setDraft={() => {}}
          decisionError={() => ""}
          outcome={() => cardOutcome}
          onSend={() => {}}
          onDiscard={() => {}}
          onReload={() => {}}
          setStatusRef={() => {}}
        />
      ))
      expect(
        container.querySelector('[data-email-sent-receipt="true"]')
      ).toBeNull()
    }
  )
})

it("previews Gmail attachments without submitting the edited draft", async () => {
  const { onSend } = mount(
    {
      ...presentation("Hello"),
      attachments: 1,
      attachmentFiles: [
        {
          artifactId: "file",
          revision: 2,
          name: "notes.txt",
          contentType: "text/plain",
          sizeBytes: 5,
          resolved: true,
        },
      ],
    },
    { body: "Edited" }
  )
  fireEvent.click(screen.getByRole("button", { name: /notes.txt/ }))
  expect(await screen.findByText("Notes")).toBeVisible()
  expect(onSend).not.toHaveBeenCalled()
})
vi.mock("@/api/agentArtifacts", async (original) => ({
  ...(await original<typeof import("@/api/agentArtifacts")>()),
  fetchAgentArtifactContent: async () =>
    new Response("Notes", {
      headers: { "X-Artifact-Revision": "2", "Content-Type": "text/plain" },
    }),
}))
