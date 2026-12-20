import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { PrivateRecall } from "./PrivateRecall"
vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
afterEach(cleanup)
it("requires review on every question and pauses on provider failure", async () => {
  const session = {
    read: async () => true,
    migrate: vi.fn(),
    search: vi.fn(async () => [{ id: "one", text: "Private detail" }]),
    ask: vi.fn().mockRejectedValue(new Error("Unavailable")),
  }
  render(() => <PrivateRecall session={session} />)
  flush()
  const input = await screen.findByLabelText("Private question")
  fireEvent.input(input, { target: { value: "Where?" } })
  flush()
  fireEvent.click(screen.getByText("Find relevant memories"))
  await screen.findByText("Private detail")
  expect(session.ask).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText("Exclude"))
  flush()
  expect(screen.queryByText("Private detail")).toBeNull()
  fireEvent.click(screen.getByText("Send to ZDR model"))
  await waitFor(() => expect(session.ask).toHaveBeenCalledWith("Where?", []))
  await screen.findByRole("alert")
  fireEvent.input(input, { target: { value: "Changed" } })
  flush()
  expect(screen.queryByText("Send to ZDR model")).toBeNull()
  expect(session.ask).toHaveBeenCalledTimes(1)
})
