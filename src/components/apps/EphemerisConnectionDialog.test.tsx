import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MCPServer } from "@/api/mcpServers"
import { EphemerisConnectionDialog } from "./EphemerisConnectionDialog"
import { ephemerisRequest } from "./ephemeris"

const state = vi.hoisted(() => ({
  servers: [] as MCPServer[],
  user: () => ({ uid: "fixture-user" }),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  validate: vi.fn(),
  validateKey: vi.fn(),
  refresh: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => state.user() }),
}))
vi.mock("@/hooks/useMCPServers", () => ({
  useMCPServersList: () => ({
    isSuccess: true,
    isFetched: true,
    isError: false,
    error: null,
    get data() {
      return { servers: state.servers }
    },
  }),
}))
vi.mock("@/hooks/useWorkflowTemplates", () => ({
  useRefreshConnections: () => state.refresh,
}))
vi.mock("@/lib/errors", () => ({
  notifyError: (...args: unknown[]) => state.error(...args),
}))
vi.mock("@/api/mcpServers", () => ({
  createMCPServer: (...args: unknown[]) => state.create(...args),
  updateMCPServer: (...args: unknown[]) => state.update(...args),
  deleteMCPServer: (...args: unknown[]) => state.remove(...args),
  validateEphemerisConnection: (...args: unknown[]) => state.validate(...args),
  validateEphemerisKey: (...args: unknown[]) => state.validateKey(...args),
}))

function fixture(): MCPServer {
  return {
    ...ephemerisRequest("pc_live_saved_secret"),
    id: "saved",
    user_id: "fixture-user",
    created_at: new Date(),
    updated_at: new Date(),
  }
}
function mount(onOpenChange: (open: boolean) => void = () => {}) {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <EphemerisConnectionDialog open={true} onOpenChange={onOpenChange} />
    </QueryClientProvider>
  ))
}
afterEach(cleanup)
beforeEach(() => {
  vi.clearAllMocks()
  state.user = () => ({ uid: "fixture-user" })
  state.servers = []
  state.create.mockResolvedValue({ ok: { id: "new" } })
  state.update.mockResolvedValue({ ok: { id: "saved" } })
  state.remove.mockResolvedValue({ ok: { success: true } })
  state.validate.mockResolvedValue({ ok: { connected: true } })
  state.validateKey.mockResolvedValue({ ok: { connected: true } })
})
describe("Ephemeris key setup", () => {
  it("saves a bearer key, validates the account, clears the form and refreshes templates", async () => {
    mount()
    const input = screen.getByLabelText("Ephemeris API key") as HTMLInputElement
    expect(input.type).toBe("password")
    fireEvent.input(input, { target: { value: "pc_live_new" } })
    fireEvent.click(screen.getByRole("button", { name: "Save and validate" }))
    await waitFor(() => expect(state.create).toHaveBeenCalled())
    expect(state.validateKey).toHaveBeenCalledWith("pc_live_new")
    expect(state.create).toHaveBeenCalledWith(ephemerisRequest("pc_live_new"))
    expect(input.value).toBe("")
    await waitFor(() => expect(state.refresh).toHaveBeenCalled())
    expect(state.error).not.toHaveBeenCalled()
  })
  it("rotates the existing managed connection without displaying its saved key", async () => {
    state.servers = [fixture()]
    mount()
    const input = (await screen.findByLabelText(
      "Replacement API key"
    )) as HTMLInputElement
    expect(input.value).toBe("")
    expect(document.body.textContent).not.toContain("pc_live_saved_secret")
    fireEvent.input(input, { target: { value: "pc_live_rotated" } })
    fireEvent.click(screen.getByRole("button", { name: "Save and validate" }))
    await waitFor(() => expect(state.update).toHaveBeenCalled())
    expect(state.validateKey).toHaveBeenCalledWith("pc_live_rotated")
    expect(state.update).toHaveBeenCalledWith(
      "saved",
      ephemerisRequest("pc_live_rotated")
    )
    expect(state.create).not.toHaveBeenCalled()
  })
  it("deletes the saved connection and refreshes readiness", async () => {
    state.servers = [fixture()]
    mount()
    fireEvent.click(
      await screen.findByRole("button", { name: "Disconnect Ephemeris" })
    )
    await waitFor(() => expect(state.remove).toHaveBeenCalledWith("saved"))
    await waitFor(() => expect(state.refresh).toHaveBeenCalled())
    expect(state.validateKey).not.toHaveBeenCalled()
  })
  it("does not claim successful validation or retry a rejected key", async () => {
    state.servers = [fixture()]
    state.validate.mockResolvedValue({
      err: new Error("provider-private-sentinel"),
    })
    mount()
    await waitFor(() => expect(state.validate).toHaveBeenCalledTimes(1))
    fireEvent.click(
      await screen.findByRole("button", { name: "Validate saved key" })
    )
    await waitFor(() => expect(state.error).toHaveBeenCalledTimes(1))
    expect(state.validate).toHaveBeenCalledTimes(2)
    expect(
      screen.queryByText("API key validated. Forecasting tools are available.")
    ).not.toBeInTheDocument()
    expect(document.body.textContent).not.toContain("provider-private-sentinel")
  })
  it("keeps the working key when a replacement fails validation", async () => {
    state.servers = [fixture()]
    state.validateKey.mockResolvedValue({ err: new Error("invalid candidate") })
    mount()
    fireEvent.input(await screen.findByLabelText("Replacement API key"), {
      target: { value: "bad-replacement" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save and validate" }))
    await waitFor(() => expect(state.error).toHaveBeenCalledTimes(1))
    expect(state.update).not.toHaveBeenCalled()
    expect(state.create).not.toHaveBeenCalled()
    expect(state.servers[0].config.headers?.Authorization).toBe(
      "Bearer pc_live_saved_secret"
    )
  })
  it("allows closing while validation is pending", async () => {
    state.validateKey.mockReturnValue(new Promise(() => {}))
    const close = vi.fn()
    mount(close)
    fireEvent.input(screen.getByLabelText("Ephemeris API key"), {
      target: { value: "pending-candidate" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save and validate" }))
    await waitFor(() => expect(state.validateKey).toHaveBeenCalled())
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(close).toHaveBeenCalledWith(false)
  })
  it("does not save a candidate after the dialog is dismissed", async () => {
    let resolve!: (value: unknown) => void
    state.validateKey.mockReturnValue(new Promise((done) => (resolve = done)))
    mount()
    fireEvent.input(screen.getByLabelText("Ephemeris API key"), {
      target: { value: "pending-candidate" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save and validate" }))
    await waitFor(() => expect(state.validateKey).toHaveBeenCalled())
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    resolve({ ok: { connected: true } })
    await waitFor(() => expect(state.refresh).toHaveBeenCalled())
    expect(state.create).not.toHaveBeenCalled()
    expect(state.update).not.toHaveBeenCalled()
  })
  it("keeps a pending save guarded after closing and remounting", async () => {
    let resolve!: (value: unknown) => void
    state.create.mockReturnValue(new Promise((done) => (resolve = done)))
    const client = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false },
      },
    })
    const [open, setOpen] = createSignal(true)
    render(() => (
      <QueryClientProvider client={client}>
        <Show when={open()}>
          <EphemerisConnectionDialog open={true} onOpenChange={setOpen} />
        </Show>
      </QueryClientProvider>
    ))
    fireEvent.input(screen.getByLabelText("Ephemeris API key"), {
      target: { value: "first-candidate" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save and validate" }))
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    await waitFor(() =>
      expect(screen.queryByLabelText("Ephemeris API key")).toBeNull()
    )
    setOpen(true)
    const save = await screen.findByRole("button", {
      name: "Save and validate",
    })
    fireEvent.input(screen.getByLabelText("Ephemeris API key"), {
      target: { value: "second-candidate" },
    })
    expect(save).toBeDisabled()
    fireEvent.click(save)
    expect(state.create).toHaveBeenCalledTimes(1)
    expect(state.validateKey).toHaveBeenCalledTimes(1)
    resolve({ ok: { id: "new" } })
    await waitFor(() =>
      expect(screen.getByLabelText("Ephemeris API key")).not.toBeDisabled()
    )
    fireEvent.input(screen.getByLabelText("Ephemeris API key"), {
      target: { value: "second-candidate" },
    })
    expect(save).not.toBeDisabled()
  })
  it("keeps an earlier account's pending save guarded after switching accounts", async () => {
    const [user, setUser] = createSignal({ uid: "fixture-user" })
    state.user = user
    let resolve!: (value: unknown) => void
    state.create.mockReturnValue(new Promise((done) => (resolve = done)))
    mount()
    fireEvent.input(screen.getByLabelText("Ephemeris API key"), {
      target: { value: "first-account-candidate" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save and validate" }))
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1))
    setUser({ uid: "second-account" })
    await waitFor(() =>
      expect(screen.getByLabelText("Ephemeris API key")).toHaveValue("")
    )
    expect(screen.getByLabelText("Ephemeris API key")).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Save and validate" })
    ).toBeDisabled()
    resolve({ ok: { id: "first-account-server" } })
    await waitFor(() =>
      expect(screen.getByLabelText("Ephemeris API key")).not.toBeDisabled()
    )
    expect(state.create).toHaveBeenCalledTimes(1)
  })
  it("checks a saved key on open and shows revoked access as needing attention", async () => {
    state.servers = [fixture()]
    state.validate.mockResolvedValue({ err: new Error("revoked") })
    mount()
    await waitFor(() => expect(state.validate).toHaveBeenCalledTimes(1))
    await screen.findByText("Needs attention")
    expect(screen.queryByText("Connected")).not.toBeInTheDocument()
  })
})
