import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"
import KeyShareControl from "./KeyShareControl"
import type { JSX } from "@solidjs/web"

const mocks = vi.hoisted(() => ({
  shareUserKey: vi.fn(),
  unshareUserKey: vi.fn(),
  companies: [] as unknown[],
  shares: [] as unknown[],
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )
  return { Building2: Icon, Loader2: Icon, Share2: Icon, X: Icon }
})

vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock("@/api/orgInference", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/orgInference")>()
  return {
    ...actual,
    shareUserKey: mocks.shareUserKey,
    unshareUserKey: mocks.unshareUserKey,
  }
})

vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: (opts: { url: string | (() => string) }) => ({
    get data() {
      const url = typeof opts.url === "function" ? opts.url() : opts.url
      if (url === "/api/v5/companies") return { companies: mocks.companies }
      if (url.endsWith("/shares")) return { shares: mocks.shares }
      return undefined
    },
    isLoading: false,
    isPending: false,
    isSuccess: true,
    isError: false,
    refetch: vi.fn(),
  }),
}))

function renderControl(configured = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <KeyShareControl provider="openrouter" configured={configured} />
    </QueryClientProvider>
  ))
}

const acme = {
  id: "c1",
  slug: "acme",
  name: "Acme",
  kind: "company",
  role: "owner",
  description: "",
  createdAt: "",
  mainKgID: "",
}
const viewerOrg = {
  ...acme,
  id: "c2",
  slug: "other",
  name: "Other",
  role: "viewer",
}

describe("KeyShareControl", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.companies = []
    mocks.shares = []
  })

  it("renders nothing without a manageable organization or a configured key", () => {
    mocks.companies = [viewerOrg]
    renderControl(true)
    expect(screen.queryByTestId("key-share-control")).toBeNull()
    mocks.companies = [acme]
    renderControl(false)
    expect(screen.queryByTestId("key-share-control")).toBeNull()
  })

  it("shares a configured key with a manager-role organization", async () => {
    mocks.companies = [acme, viewerOrg]
    mocks.shareUserKey.mockResolvedValue({ ok: {} })
    renderControl()
    const button = screen.getByRole("button", { name: /Share with Acme/ })
    expect(
      screen.queryByRole("button", { name: /Share with Other/ })
    ).toBeNull()
    fireEvent.click(button)
    flush()
    await waitFor(() =>
      expect(mocks.shareUserKey).toHaveBeenCalledWith("openrouter", "c1")
    )
  })

  it("lists existing shares with a withdraw action", async () => {
    mocks.companies = [acme]
    mocks.shares = [
      { companyId: "c1", companyName: "Acme", companySlug: "acme" },
    ]
    mocks.unshareUserKey.mockResolvedValue({ ok: {} })
    renderControl()
    expect(screen.getByText(/Shared with/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Share with Acme/ })).toBeNull()
    fireEvent.click(
      screen.getByRole("button", { name: /Withdraw share with Acme/ })
    )
    flush()
    await waitFor(() =>
      expect(mocks.unshareUserKey).toHaveBeenCalledWith("openrouter", "c1")
    )
  })
})
