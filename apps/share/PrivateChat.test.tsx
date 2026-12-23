import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import { PrivateChat } from "./PrivateChat"
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it("keeps questions, follow-ups and safe citations on Share until cleared", async () => {
  const stream = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () =>
      new Response(
        'event: chat.content\ndata: {"data":"**Answer** [Note](/s/note) [Other](https://example.org)"}\n\nevent: done\ndata: {}\n\n',
        { headers: { "Content-Type": "text/event-stream" } }
      )
  )
  vi.stubGlobal("fetch", stream)
  const initial = location.href
  render(() => (
    <PrivateChat
      handle="creator/notes"
      revision="r"
      subject="note"
      refresh={vi.fn()}
    />
  ))
  expect(stream).not.toHaveBeenCalled()
  const box = screen.getByLabelText("Message Ditto")
  fireEvent.click(screen.getByText("What are the main takeaways?"))
  flush()
  expect((box as HTMLTextAreaElement).value).toBe(
    "What are the main takeaways?"
  )
  expect(stream).not.toHaveBeenCalled()
  const send = async (text: string, n: number) => {
    fireEvent.input(box, { target: { value: text } })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Send" }))
    await waitFor(() => expect(screen.getAllByRole("link")).toHaveLength(n))
  }
  await send("First?", 1)
  expect(screen.getByRole("link").getAttribute("href")).toBe(
    new URL("/s/note", initial).href
  )
  await send("Why?", 2)
  expect(stream.mock.calls[1]?.[0]).toBe(
    "/api/profile/chat?handle=creator%2Fnotes"
  )
  const body = JSON.parse(String(stream.mock.calls[1]?.[1]?.body))
  expect(body).toMatchObject({
    Question: "Why?",
    Subject: "note",
    Revision: "r",
  })
  expect(body.History).toContain("First?")
  expect(location.href).toBe(initial)
  fireEvent.click(screen.getByRole("button", { name: "Clear chat" }))
  flush()
  expect(screen.queryByText("First?")).toBeNull()
})
