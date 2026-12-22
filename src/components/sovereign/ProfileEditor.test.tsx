import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import { ProfileEditor } from "./ProfileEditor"
const request = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: request }))
afterEach(() => {
  cleanup()
  request.mockReset()
})
const directory = {
  agents: [
    {
      id: "a",
      name: "Assistant",
      kind: "chat",
      status: "active",
      kgId: "",
      mainThreadId: "thread",
    },
  ],
}
const key = JSON.stringify(["a", "thread"])
const raw = JSON.stringify({
  fields: [
    { label: "City", value: "Portland" },
    { label: "ZIP", value: "01000" },
  ],
  agents: [key],
})
const save = vi.fn()
function mount(existing: boolean) {
  render(() => (
    <ProfileEditor
      draft={{ kind: "Address", name: "Home", raw: existing ? raw : undefined }}
      uid="u"
      save={save}
      close={() => {}}
      read={async () => raw}
      current={() => true}
    />
  ))
  fireEvent.click(screen.getByText("Choose agents"))
}
it("asks for an address draft without values and waits for review before saving", async () => {
  request
    .mockResolvedValueOnce(directory)
    .mockResolvedValueOnce(directory)
    .mockResolvedValueOnce({ shares: [], invites: [] })
    .mockResolvedValueOnce({ messageID: "m" })
    .mockImplementationOnce(async () => ({
      items: [
        {
          agentSaved: false,
          authorUID: "u",
          sessionID: "thread",
          input: [
            { type: "text", content: request.mock.calls[3][2].body.content },
          ],
          output: [{ type: "text", content: "City: Boston" }],
        },
      ],
    }))
  mount(false)
  fireEvent.click(await screen.findByRole("checkbox"))
  flush()
  fireEvent.click(screen.getByText("Request draft"))
  await screen.findByText(/Draft requested/)
  expect(request.mock.calls[3][2].body.content).not.toContain("Home")
  fireEvent.click(screen.getByText("Review draft"))
  await screen.findByDisplayValue("Boston")
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText("Save item"))
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      "Home",
      JSON.stringify({
        fields: [{ label: "City", value: "Boston" }],
        agents: [key],
      })
    )
  )
})
it("requires field selection, sends only the selected value and removes access", async () => {
  request
    .mockResolvedValueOnce(directory)
    .mockResolvedValueOnce(directory)
    .mockResolvedValueOnce({ shares: [], invites: [] })
    .mockResolvedValueOnce({ messageID: "m" })
  mount(true)
  fireEvent.change(await screen.findByRole("combobox"), {
    target: { value: key },
  })
  flush()
  const send = screen.getByRole("button", {
    name: /Send selected/,
  }) as HTMLButtonElement
  expect(send.disabled).toBe(true)
  fireEvent.click(screen.getByRole("checkbox", { name: /Portland/ }))
  flush()
  fireEvent.click(send)
  await screen.findByText(/Queued in/)
  expect(request.mock.calls[3][2].body.content).not.toContain("01000")
  fireEvent.click(screen.getByRole("checkbox", { name: /Assistant/ }))
  flush()
  expect(screen.queryByRole("button", { name: /Send selected/ })).toBeNull()
})
it("keeps the user's draft available when a paired device has newer data", async () => {
  const { ProfileConflict } = await import("@/lib/sovereign/profiles")
  save.mockRejectedValueOnce(new ProfileConflict("Item changed"))
  request.mockResolvedValueOnce(directory)
  mount(true)
  await screen.findByRole("combobox")
  fireEvent.input(screen.getByLabelText("City"), { target: { value: "Tokyo" } })
  flush()
  fireEvent.click(screen.getByText("Save item"))
  await screen.findByText(/changed on another device/)
  expect(screen.getByDisplayValue("Tokyo")).toBeTruthy()
  expect(
    (screen.getByText("Cancel").closest("fieldset") as HTMLFieldSetElement)
      .disabled
  ).toBe(false)
})
