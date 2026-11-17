import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import PeerEarningsCard from "./PeerEarningsCard"

const price = (credits: number, usd: string) => ({
  fee_credits: credits,
  fee_usd: usd,
  fee_label: `${credits} credits (≈ ${usd})`,
})

let body: unknown
let status = 200
const urls: string[] = []

function respond(url: string) {
  urls.push(url)
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    })
  )
}

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: (url: string) => respond(url),
  fetchWithDittoHeadersForUser: (_user: unknown, url: string) => respond(url),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

function renderCard() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <PeerEarningsCard />
    </QueryClientProvider>
  ))
}

beforeEach(() => {
  urls.length = 0
  status = 200
  body = {
    balance_effect: {
      earned: price(1_000_000, "$0.001"),
      spent: price(2_000_000, "$0.002"),
    },
    entries: [
      {
        at: "2026-11-17T16:00:00Z",
        kind: "fee_earned",
        direction: "in",
        credits: 1_000_000,
        price: price(1_000_000, "$0.001"),
        label: "Earned from @alice messaging Travel agent",
        agent: "Travel agent",
        counterparty: "@alice",
      },
      {
        at: "2026-11-17T15:00:00Z",
        kind: "fee_paid",
        direction: "out",
        credits: 2_000_000,
        price: price(2_000_000, "$0.002"),
        label: "Paid @bob's Research agent",
        agent: "Research agent",
        counterparty: "@bob",
      },
    ],
  }
})

describe("PeerEarningsCard", () => {
  it("lists earnings and payments with the cash-out note", async () => {
    renderCard()
    expect(await screen.findByText("Agent earnings")).toBeInTheDocument()
    expect(urls[0]).toContain("/api/v5/peer/earnings?limit=50")
    expect(
      screen.getByText(
        "Earned credits can be spent in Ditto. Cash-out isn't available yet."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText("Earned from @alice messaging Travel agent")
    ).toBeInTheDocument()
    const amounts = screen
      .getAllByTestId("peer-earnings-amount")
      .map((el) => el.textContent)
    expect(amounts).toEqual(["+$0.001", "−$0.002"])
    expect(screen.getByTestId("peer-earnings-summary")).toHaveTextContent(
      "Earned: 1000000 credits (≈ $0.001)"
    )
  })

  it("renders nothing with no entries or when the feature is off", async () => {
    body = {
      balance_effect: {
        earned: price(0, "$0.00"),
        spent: price(0, "$0.00"),
      },
      entries: [],
    }
    const first = renderCard()
    await waitFor(() => expect(urls).toHaveLength(1))
    flush()
    expect(screen.queryByText("Agent earnings")).toBeNull()
    first.unmount()

    status = 403
    body = { status: 403, message: "off", code: "peer_inbox_disabled" }
    renderCard()
    await waitFor(() => expect(urls).toHaveLength(2))
    flush()
    expect(screen.queryByText("Agent earnings")).toBeNull()
  })

  it("lists two identical moves separately and says when the list is capped", async () => {
    const same = {
      at: "2026-11-17T16:00:00Z",
      kind: "fee_earned",
      direction: "in",
      credits: 1_000_000,
      price: price(1_000_000, "$0.001"),
      label: "Earned from @alice messaging Travel agent",
    }
    const rest = Array.from({ length: 48 }, (_, i) => ({
      ...same,
      at: new Date(Date.UTC(2026, 10, 16, 0, i)).toISOString(),
      label: `Earned from @bob #${i}`,
    }))
    body = {
      balance_effect: {
        earned: price(50_000_000, "$0.05"),
        spent: price(0, "$0.00"),
      },
      entries: [same, { ...same }, ...rest],
    }
    renderCard()
    expect(await screen.findByText("Agent earnings")).toBeInTheDocument()
    expect(
      screen.getAllByText("Earned from @alice messaging Travel agent")
    ).toHaveLength(2)
    expect(screen.getAllByTestId("peer-earnings-amount")).toHaveLength(50)
    expect(screen.getByTestId("peer-earnings-capped")).toHaveTextContent(
      "Your latest 50"
    )
  })

  it("says a failed load and retries it, instead of showing nothing", async () => {
    status = 500
    body = { status: 500, message: "boom", code: "unknown" }
    renderCard()
    expect(await screen.findByTestId("peer-earnings-error")).toBeInTheDocument()
    expect(screen.getByText("Agent earnings")).toBeInTheDocument()
    status = 200
    body = {
      balance_effect: {
        earned: price(1_000_000, "$0.001"),
        spent: price(0, "$0.00"),
      },
      entries: [
        {
          at: "2026-11-17T16:00:00Z",
          kind: "fee_earned",
          direction: "in",
          credits: 1_000_000,
          price: price(1_000_000, "$0.001"),
          label: "Earned from @alice messaging Travel agent",
        },
      ],
    }
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(
      await screen.findByText("Earned from @alice messaging Travel agent")
    ).toBeInTheDocument()
    expect(screen.queryByTestId("peer-earnings-error")).toBeNull()
  })
})
