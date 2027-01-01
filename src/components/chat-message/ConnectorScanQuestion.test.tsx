import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { offerScan, scanOffers } from "@/lib/connectorScan"
import ConnectorScanQuestion from "./ConnectorScanQuestion"

const complete = vi.hoisted(() => vi.fn())
vi.mock("@/api/composio", () => ({ completeComposioConnection: complete }))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
const target = { threadId: "main", kgID: "" }
const mount = (uid = "me", kgID = "") =>
  render(() => <ConnectorScanQuestion uid={uid} threadId="main" kgID={kgID} />)
afterEach(() => {
  cleanup()
  localStorage.clear()
  complete.mockReset()
})

it.each([
  ["gmail", /scan your inbox/],
  ["googlecalendar", /through your calendar/],
  ["googlesuper", /through your inbox and calendar/],
])(
  "keeps %s scoped through remount and sends only on Yes",
  async (slug, question) => {
    offerScan("me", { slug, id: "ca", replyTarget: target })
    mount("other").unmount()
    mount("me", "team")
    expect(screen.queryByRole("button")).toBeNull()
    cleanup()
    mount()
    expect(screen.getByText(question)).toBeVisible()
    expect(complete).not.toHaveBeenCalled()
    complete
      .mockResolvedValueOnce({ ok: { status: "finished" } })
      .mockResolvedValueOnce({
        ok: { status: "active", connectedAccountId: "ca", reused: false },
      })
    fireEvent.click(screen.getByText("Yes"))
    await screen.findByRole("alert")
    fireEvent.click(screen.getByText("Yes"))
    await waitFor(() => expect(scanOffers("me")).toEqual([]))
    expect(complete).toHaveBeenCalledWith("me", slug, "ca", target, "yes")
  }
)
it("skips without a request, ignores reconnects and already answered grants", () => {
  const pending = { slug: "gmail", id: "ca", replyTarget: target }
  expect(offerScan("me", { ...pending, reconnect: true })).toBe(false)
  expect(
    offerScan("me", {
      ...pending,
      replyTarget: { ...target, gmailScan: "skip" },
    })
  ).toBe(false)
  mount()
  offerScan("me", pending)
  return screen.findByText("No").then((button) => {
    fireEvent.click(button)
    cleanup()
    mount()
    expect(screen.queryByRole("button")).toBeNull()
    expect(complete).not.toHaveBeenCalled()
  })
})

it("rechecks pending without another tap and retires a reused connection", async () => {
  offerScan("me", { slug: "gmail", id: "ca", replyTarget: target })
  complete
    .mockResolvedValueOnce({ ok: { status: "pending" } })
    .mockResolvedValueOnce({
      ok: { status: "active", reused: true, connectedAccountId: "other" },
    })
  mount()
  fireEvent.click(screen.getByText("Yes"))
  await screen.findByRole("status")
  expect(screen.queryByRole("button")).toBeNull()
  await waitFor(() => expect(scanOffers("me")).toEqual([]), { timeout: 3000 })
  expect(complete).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole("alert")).toBeNull()
})
