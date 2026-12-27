import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type Connection, ConnectionSchema } from "@/api/connectors"
import SlackHistoryImport from "./SlackHistoryImport"
import type { JSX } from "@solidjs/web"

const mocks = vi.hoisted(() => ({
  importConnectionHistory: vi.fn(),
  notifyError: vi.fn(),
}))

vi.mock("@/api/connectors", async (original) => ({
  ...(await original<typeof import("@/api/connectors")>()),
  importConnectionHistory: mocks.importConnectionHistory,
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("@/i18n", () => ({
  T: (props: { children: JSX.Element }) => <>{props.children}</>,
  msg: (key: string) => key,
  useT: () => (key: string) => key,
}))

const connection = (overrides: Partial<Connection> = {}): Connection => ({
  ...ConnectionSchema.parse({ id: "c1", provider: "slack", status: "active" }),
  ...overrides,
})

const renderImport = (conn = connection()) => {
  const onRefresh = vi.fn()
  render(() => <SlackHistoryImport connection={conn} onRefresh={onRefresh} />)
  return onRefresh
}

const importButton = () => screen.getByRole("button", { name: /Import/ })

beforeEach(() => {
  mocks.importConnectionHistory.mockReset()
  mocks.notifyError.mockReset()
})
afterEach(cleanup)

describe("SlackHistoryImport", () => {
  it("starts only when pressed, then refreshes the connection", async () => {
    mocks.importConnectionHistory.mockResolvedValue({
      ok: { started: true, connection: connection({ isCatchingUp: true }) },
    })
    const onRefresh = renderImport()
    expect(mocks.importConnectionHistory).not.toHaveBeenCalled()

    fireEvent.click(importButton())
    await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce())
    expect(mocks.importConnectionHistory).toHaveBeenCalledExactlyOnceWith("c1")
    expect(screen.queryByText(/already imported/)).toBeNull()
  })

  it("cannot be started twice while an import runs", () => {
    renderImport(connection({ isCatchingUp: true }))
    expect(importButton()).toBeDisabled()
    expect(screen.getByRole("status")).toHaveTextContent(/can take hours/)
  })

  it("says when the history is already imported", async () => {
    mocks.importConnectionHistory.mockResolvedValue({
      ok: { started: false, connection: connection() },
    })
    renderImport()
    fireEvent.click(importButton())
    expect(await screen.findByText(/already imported/)).toBeVisible()
  })

  it("does not claim completion when the status is unknown", async () => {
    mocks.importConnectionHistory.mockResolvedValue({
      ok: { started: false, connection: null },
    })
    const onRefresh = renderImport()
    fireEvent.click(importButton())
    await waitFor(() => expect(onRefresh).toHaveBeenCalledOnce())
    expect(screen.queryByText(/already imported/)).toBeNull()
  })

  it("reports conversations Slack would not share", () => {
    renderImport(connection({ historyIncomplete: true }))
    expect(screen.getByRole("status")).toHaveTextContent(/no longer lets/)
  })

  it("explains a failure and can be retried", async () => {
    const err = new Error("provider detail")
    mocks.importConnectionHistory.mockResolvedValue({ err })
    const onRefresh = renderImport()
    fireEvent.click(importButton())
    await waitFor(() => expect(mocks.notifyError).toHaveBeenCalledOnce())
    expect(mocks.notifyError.mock.calls[0][0]).toBe(err)
    expect(onRefresh).not.toHaveBeenCalled()
    expect(screen.queryByText("provider detail")).toBeNull()
    await waitFor(() => expect(importButton()).toBeEnabled())
  })
})
