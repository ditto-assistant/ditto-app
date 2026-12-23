import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { MessagesPermissions } from "./MessagesPermissions"

const api = vi.hoisted(() => ({
  setMessagesPermission: vi.fn(),
  messagesSettings: vi.fn(),
}))
vi.mock("./local-chat-state", () => ({
  bridge: () => api,
  refreshChannel: vi.fn(),
}))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

it("opens Full Disk Access only after native approval and leaves sending off", async () => {
  api.setMessagesPermission
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true)
  render(() => (
    <MessagesPermissions
      status={{ connected: false, messagesRead: false, readOnly: true }}
    />
  ))
  const read = screen.getByRole("switch", {
    name: "Read texts",
  }) as HTMLInputElement
  const send = screen.getByRole("switch", {
    name: "Send texts as you",
  }) as HTMLInputElement
  expect(send.disabled).toBe(true)
  await fireEvent.click(read)
  await waitFor(() => expect(read.disabled).toBe(false))
  expect(read.checked).toBe(false)
  expect(api.messagesSettings).not.toHaveBeenCalled()
  await fireEvent.click(read)
  await waitFor(() => expect(api.messagesSettings).toHaveBeenCalledOnce())
  expect(api.setMessagesPermission).toHaveBeenCalledWith("read", true)
  expect(send.checked).toBe(false)
})

it("requests sending separately without opening disk settings", async () => {
  api.setMessagesPermission.mockResolvedValue(true)
  const { container } = render(() => (
    <MessagesPermissions
      status={{ connected: true, messagesRead: true, readOnly: true }}
    />
  ))
  container.querySelector("details")!.open = true
  fireEvent.click(screen.getByRole("switch", { name: "Send texts as you" }))
  await waitFor(() =>
    expect(api.setMessagesPermission).toHaveBeenCalledWith("send", true)
  )
  expect(api.messagesSettings).not.toHaveBeenCalled()
})
