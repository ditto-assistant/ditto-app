import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { createSignal } from "solid-js"
import MCPClientReorgPreview from "./MCPClientReorgPreview"

const api = vi.hoisted(() => ({ preview: vi.fn() }))
const scope = vi.hoisted(() => ({ kg: (): string | undefined => "space-a" }))
vi.mock("@/api/mcpCleanup", () => ({ previewMCPClientReorg: api.preview }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => scope.kg(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "owner" }) }),
}))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))
vi.mock("@/i18n", () => ({
  T: (props: { children: unknown }) => props.children,
  msg: (s: string) => s,
  useT: () => (s: string) => s,
}))
it("does not request Personal Main while a Space is unresolved", async () => {
  scope.kg = () => undefined
  const client = new QueryClient()
  render(() => (
    <QueryClientProvider client={client}>
      <MCPClientReorgPreview />
    </QueryClientProvider>
  ))
  const button = screen.getByRole("button", {
    name: "Preview client organization",
  })
  expect(button).toBeDisabled()
  await fireEvent.click(button)
  expect(api.preview).not.toHaveBeenCalled()
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  api.preview.mockReset()
  scope.kg = () => "space-a"
})

it("ignores a pending later page after leaving and returning to a Space", async () => {
  const [kg, setKg] = createSignal("space-a")
  scope.kg = kg
  let resolvePage!: (value: unknown) => void
  api.preview
    .mockResolvedValueOnce({
      items: [],
      nextCursor: "old-page",
      scanned: 4,
      applied: false,
    })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePage = resolve
        })
    )
    .mockResolvedValueOnce({
      items: [],
      nextCursor: "",
      scanned: 0,
      applied: false,
    })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <MCPClientReorgPreview />
    </QueryClientProvider>
  ))
  await fireEvent.click(
    screen.getByRole("button", { name: "Preview client organization" })
  )
  await fireEvent.click(
    await screen.findByRole("button", { name: "Continue preview" })
  )
  setKg("space-b")
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull())
  setKg("space-a")
  resolvePage({
    items: [
      {
        memoryId: "stale",
        title: "Abandoned page",
        threadTitle: "Old cursor",
        reason: "Old session",
      },
    ],
    nextCursor: "stale-next",
    scanned: 4,
    applied: false,
  })
  const start = await screen.findByRole("button", {
    name: "Preview client organization",
  })
  await waitFor(() => expect(start).not.toBeDisabled())
  expect(screen.queryByText("Abandoned page")).toBeNull()
  expect(screen.queryByRole("status")).toBeNull()
  await fireEvent.click(start)
  await waitFor(() =>
    expect(api.preview).toHaveBeenLastCalledWith("space-a", "")
  )
})
it("pages the preview in the selected Space and offers no apply action", async () => {
  api.preview
    .mockResolvedValueOnce({
      items: [
        {
          memoryId: "memory-a",
          title: "Old task",
          client: { name: "ChatGPT" },
          threadTitle: "Project A",
          reason: "Inferred from historical evidence",
        },
      ],
      nextCursor: "next-a",
      scanned: 4,
      applied: false,
    })
    .mockResolvedValueOnce({
      items: [],
      nextCursor: "",
      scanned: 1,
      applied: false,
    })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <MCPClientReorgPreview />
    </QueryClientProvider>
  ))
  expect(api.preview).not.toHaveBeenCalled()
  await fireEvent.click(
    screen.getByRole("button", { name: "Preview client organization" })
  )
  await screen.findByText("Old task")
  expect(api.preview).toHaveBeenCalledWith("space-a", "")
  expect(screen.queryByRole("button", { name: /apply|approve/i })).toBeNull()
  await fireEvent.click(
    await screen.findByRole("button", { name: "Continue preview" })
  )
  await waitFor(() =>
    expect(api.preview).toHaveBeenLastCalledWith("space-a", "next-a")
  )
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Preview client organization" })
    ).toBeDisabled()
  )
})
