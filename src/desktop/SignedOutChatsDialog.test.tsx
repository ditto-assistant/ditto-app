import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AppTranslationProvider } from "@/i18n"
import SignedOutChatsDialog from "./SignedOutChatsDialog"
import { signedOutChatCount } from "./signedOutChats"

const chat = (id: string, title: string) => ({
  session_id: id,
  title,
  started_at: "2026-12-30T10:00:00Z",
  updated_at: "2026-12-30T10:00:00Z",
  message_count: 1,
})
const sessions = [chat("a", "Garden plan"), chat("b", "Landlord note")]
const history = (id = "a") => ({
  ok: true,
  value: {
    sessions,
    activeSession: id,
    messages: [
      {
        id: `${id}-1`,
        session_id: id,
        role: "user",
        content: `Question in ${id}`,
        engine_id: "",
        created_at: "2026-12-30T10:00:00Z",
      },
    ],
  },
})

function open(localChatPast: unknown) {
  ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
    capabilities: { localChatPast },
  }
  render(() => (
    <AppTranslationProvider>
      <SignedOutChatsDialog uid="account-a" onClose={() => {}} />
    </AppTranslationProvider>
  ))
}

describe("SignedOutChatsDialog", () => {
  afterEach(() => {
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })

  it("lists the signed-out chats, finds one by name and opens it", async () => {
    const past = vi.fn((_uid: string, id?: string) =>
      Promise.resolve(history(id))
    )
    open(past)
    expect(await screen.findByText("Question in a")).toBeTruthy()
    expect(signedOutChatCount()).toBe(2)

    await fireEvent.input(screen.getByRole("searchbox"), {
      target: { value: "land" },
    })
    await waitFor(() => expect(screen.queryByText("Garden plan")).toBeNull())
    await fireEvent.click(screen.getByText("Landlord note"))
    expect(await screen.findByText("Question in b")).toBeTruthy()
    expect(screen.queryByText("Question in a")).toBeNull()
    expect(past).toHaveBeenLastCalledWith("account-a", "b")
  })

  it("says so when the chats can't be read, and tries again", async () => {
    const past = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, code: "local-operation-failed" })
      .mockResolvedValue(history())
    open(past)
    await fireEvent.click(await screen.findByText("Try again"))
    expect(await screen.findByText("Question in a")).toBeTruthy()
    expect(screen.queryByRole("alert")).toBeNull()
  })
})
