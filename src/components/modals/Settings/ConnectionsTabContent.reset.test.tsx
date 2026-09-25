/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import { createSignal, type JSX } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const api = vi.hoisted(() => ({
  connectors: vi.fn(),
  connections: vi.fn(),
  features: vi.fn(),
}))
const [revision, setRevision] = createSignal(0)
const [uid, setUID] = createSignal("user-a")

vi.mock("lucide-solid", () => {
  const Icon = (p: JSX.SvgSVGAttributes<SVGSVGElement>) => <svg {...p} />
  return {
    AlertTriangle: Icon,
    CheckCircle2: Icon,
    ExternalLink: Icon,
    Loader2: Icon,
    Plug: Icon,
    Plus: Icon,
    RefreshCw: Icon,
    Trash2: Icon,
    X: Icon,
  }
})
vi.mock("sonner-solid", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => (uid() ? { uid: uid() } : null),
  }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeatures: () =>
    useQuery(() => ({
      queryKey: ["features", uid()],
      queryFn: api.features,
    })),
}))
vi.mock("@/api/chatSocket", () => ({
  connectorProjectionRevision: () => revision(),
}))
vi.mock("@/api/connectors", async (original) => ({
  ...(await original<typeof import("@/api/connectors")>()),
  listConnectors: api.connectors,
  listConnections: api.connections,
  connectProvider: vi.fn(),
  disconnectConnection: vi.fn(),
  syncConnection: vi.fn(),
}))
vi.mock("./AppsTabContent", () => ({
  SlackSection: (p: { children: JSX.Element }) => <>{p.children}</>,
  DiscordSection: (p: { children: JSX.Element }) => <>{p.children}</>,
}))
vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => null,
}))
vi.mock("@/components/ui/phone-input", () => ({
  isLikelyE164: (v: string) => v.startsWith("+"),
  PhoneInput: (p: { onChange: (v: string) => void }) => (
    <input
      aria-label="Phone number"
      onInput={(e) => p.onChange(e.currentTarget.value)}
    />
  ),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/connectorOAuth", () => ({
  connectorOAuthRedirectUri: () => "https://test/callback",
  savePendingConnectorOAuth: vi.fn(),
}))

import ConnectionsTabContent from "./ConnectionsTabContent"
import { DittoHTTPError } from "@/types/errors"

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
beforeEach(() => {
  setUID("user-a")
  setRevision(0)
  api.features.mockResolvedValue({ features: { chat_connectors: true } })
})

it("retains a connected row and open focused draft through delayed projection and feature refreshes", async () => {
  let resolveFeatures!: (value: unknown) => void
  let featureCalls = 0
  api.features.mockImplementation(() => {
    featureCalls++
    if (featureCalls === 1)
      return Promise.resolve({ features: { chat_connectors: true } })
    return new Promise((resolve) => (resolveFeatures = resolve))
  })
  let resolveConnections!: (value: unknown) => void
  let connectionCalls = 0
  api.connectors.mockResolvedValue({
    ok: [
      {
        id: "telegram",
        name: "Telegram",
        authKind: "phone",
        enabled: true,
        comingSoon: false,
      },
      {
        id: "other",
        name: "Other",
        authKind: "phone",
        enabled: true,
        comingSoon: false,
      },
    ],
  })
  api.connections.mockImplementation(() => {
    connectionCalls++
    if (connectionCalls === 1)
      return Promise.resolve({
        ok: [
          {
            id: "conn-1",
            provider: "other",
            displayName: "Connected Other",
            status: "active",
            messageCount: 3,
          },
        ],
      })
    return new Promise((resolve) => (resolveConnections = resolve))
  })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <ConnectionsTabContent />
    </QueryClientProvider>
  ))
  const connected = await screen.findByText("Connected Other")
  const row = connected.closest("div.flex")!
  fireEvent.click(screen.getAllByRole("button", { name: "Connect" })[0])
  const phone = screen.getByLabelText("Phone number")
  fireEvent.input(phone, { target: { value: "+15551234567" } })
  phone.focus()

  setRevision(1)
  const featureReset = client.resetQueries({
    queryKey: ["features", uid()],
    exact: true,
  })
  await waitFor(() => {
    expect(connectionCalls).toBe(2)
    expect(client.getQueryState(["features", uid()])?.fetchStatus).toBe(
      "fetching"
    )
  })
  expect(screen.getByText("Connected Other").closest("div.flex")).toBe(row)
  expect(screen.getByDisplayValue("+15551234567")).toBe(phone)
  expect(document.activeElement).toBe(phone)

  resolveConnections({
    ok: [
      {
        id: "conn-1",
        provider: "other",
        displayName: "Fresh Other",
        status: "active",
        messageCount: 4,
      },
    ],
  })
  resolveFeatures({ features: { chat_connectors: true } })
  await featureReset
  await screen.findByText("Fresh Other")
  expect(screen.getByDisplayValue("+15551234567")).toBe(phone)

  api.connections.mockResolvedValueOnce({
    err: new DittoHTTPError(503, "temporarily unavailable"),
  })
  setRevision(2)
  await waitFor(() => expect(api.connections).toHaveBeenCalledTimes(3))
  expect(screen.getByText("Fresh Other")).toBeInTheDocument()
  expect(screen.getByDisplayValue("+15551234567")).toBe(phone)

  api.connections.mockResolvedValueOnce({
    err: new DittoHTTPError(403, "forbidden"),
  })
  setRevision(3)
  await waitFor(() => expect(api.connections).toHaveBeenCalledTimes(4))
  await waitFor(() => expect(screen.queryByText("Fresh Other")).toBeNull())
  expect(screen.queryByDisplayValue("+15551234567")).toBeNull()

  client.setQueryData(["features", uid()], {
    features: { chat_connectors: false },
  })
  await screen.findByText("Connections aren't enabled for your account yet.")
  expect(screen.queryByDisplayValue("+15551234567")).toBeNull()
})

it("remounts the panel and clears an open draft for a warm enabled UID", async () => {
  api.connectors.mockResolvedValue({
    ok: [
      {
        id: "telegram",
        name: "Telegram",
        authKind: "phone",
        enabled: true,
        comingSoon: false,
      },
    ],
  })
  api.connections.mockResolvedValue({ ok: [] })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  client.setQueryData(["features", "user-b"], {
    features: { chat_connectors: true },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <ConnectionsTabContent />
    </QueryClientProvider>
  ))
  const connect = await screen.findByRole("button", { name: "Connect" })
  fireEvent.click(connect)
  fireEvent.input(screen.getByLabelText("Phone number"), {
    target: { value: "+15551234567" },
  })

  setUID("user-b")
  setRevision(2)

  await waitFor(() =>
    expect(screen.queryByDisplayValue("+15551234567")).toBeNull()
  )
  expect(await screen.findByRole("button", { name: "Connect" })).not.toBe(
    connect
  )
})

it("retains warm rows on 503 and clears them on 403", async () => {
  api.connectors.mockResolvedValue({
    ok: [{ id: "other", name: "Other", authKind: "phone", enabled: true }],
  })
  api.connections
    .mockResolvedValueOnce({
      ok: [
        {
          id: "conn-1",
          provider: "other",
          displayName: "Connected Other",
          status: "active",
          messageCount: 0,
        },
      ],
    })
    .mockResolvedValueOnce({ err: new DittoHTTPError(503, "unavailable") })
    .mockResolvedValueOnce({ err: new DittoHTTPError(403, "forbidden") })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <ConnectionsTabContent />
    </QueryClientProvider>
  ))
  await screen.findByText("Connected Other")

  setRevision(1)
  await waitFor(() => expect(api.connections).toHaveBeenCalledTimes(2))
  expect(screen.getByText("Connected Other")).toBeInTheDocument()

  setRevision(2)
  await waitFor(() => expect(api.connections).toHaveBeenCalledTimes(3))
  await waitFor(() => expect(screen.queryByText("Connected Other")).toBeNull())
})
