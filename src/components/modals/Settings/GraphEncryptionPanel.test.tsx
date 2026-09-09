/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { GraphEncryption } from "@/api/memoryEncryption"
import { GraphEncryptionPanel } from "./GraphEncryptionPanel"

const mocks = vi.hoisted(() => ({
  state: null as GraphEncryption | null,
  isError: false,
  setTier: vi.fn(),
}))

vi.mock("@/hooks/useMemoryEncryption", () => ({
  useGraphEncryption: () => ({
    get isSuccess() {
      return mocks.state !== null
    },
    get isError() {
      return mocks.isError
    },
    get data() {
      return mocks.state ?? undefined
    },
  }),
  useEnrolGraphEncryption: () => ({ mutate: vi.fn(), isPending: false }),
  useSealSubjectText: () => ({ mutate: vi.fn(), isPending: false }),
  useSealEmbeddings: () => ({ mutate: vi.fn(), isPending: false }),
  useSetEncryptionTier: () => ({ mutate: mocks.setTier, isPending: false }),
}))

function graph(overrides: Partial<GraphEncryption> = {}): GraphEncryption {
  return {
    kgID: "user_memories_u1",
    enrolled: true,
    tier: "standard",
    subjectTextMode: "plaintext",
    embeddingMode: "plaintext",
    backfillState: "done",
    backfillError: "",
    notYetProtected: [],
    lexicalSearchDisabled: true,
    sealedTierConsequences: [
      {
        id: "a",
        capability: "Ingest stops",
        detail: "Telegram will not sync.",
      },
      { id: "b", capability: "Graph stops", detail: "No new concepts." },
    ],
    exhaustiveRescoreCap: 10000,
    ...overrides,
  }
}

afterEach(() => {
  cleanup()
  mocks.state = null
  mocks.isError = false
  mocks.setTier.mockReset()
})

describe("GraphEncryptionPanel", () => {
  it("offers to turn encryption on, and names what it costs, before enrolling", () => {
    mocks.state = graph({ enrolled: false })
    render(() => <GraphEncryptionPanel kg={() => "user_memories_u1"} />)

    expect(screen.getByText(/Turn on encryption/i)).toBeTruthy()
    // The cost has to be visible at the moment of the decision, not after.
    expect(
      screen.getByText(/Keyword search over this graph stops working/i)
    ).toBeTruthy()
  })

  // The button is the last line of defence: the backend refuses an unacknowledged
  // seal outright, so a UI that enabled it would produce an error the user cannot
  // act on. It stays disabled until every consequence is ticked.
  it("will not let a graph be sealed until every consequence is acknowledged", () => {
    mocks.state = graph()
    render(() => <GraphEncryptionPanel kg={() => "user_memories_u1"} />)

    const seal = screen.getByRole("button", { name: /Seal this graph/i })
    expect(seal.hasAttribute("disabled")).toBe(true)
    expect(mocks.setTier).not.toHaveBeenCalled()
  })

  // The list is rendered from the SERVER's response. A capability added on the
  // backend must appear here without a frontend change — that is the whole point
  // of the backend's coverage test.
  it("renders every consequence the server returned", () => {
    mocks.state = graph()
    render(() => <GraphEncryptionPanel kg={() => "user_memories_u1"} />)

    expect(screen.getByText("Ingest stops")).toBeTruthy()
    expect(screen.getByText("Graph stops")).toBeTruthy()
  })

  // Sealing before conversion finishes leaves the memories a graph already had
  // readable, permanently, because the backfill has no user present either.
  it("blocks sealing while existing memories are still being converted", () => {
    mocks.state = graph({ backfillState: "running" })
    render(() => <GraphEncryptionPanel kg={() => "user_memories_u1"} />)

    expect(
      screen.getByText(/Wait until this graph's existing memories finish/i)
    ).toBeTruthy()
    const seal = screen.getByRole("button", { name: /Seal this graph/i })
    expect(seal.hasAttribute("disabled")).toBe(true)
  })

  // Empty today. Rendered when it is not, because the backend adds an entry in
  // the same change that opens a gap — and a user opting in should see it.
  it("shows what is not covered when the server says something is not", () => {
    mocks.state = graph({ notYetProtected: ["agent chat messages"] })
    render(() => <GraphEncryptionPanel kg={() => "user_memories_u1"} />)

    expect(screen.getByText(/Not covered yet/i)).toBeTruthy()
    expect(screen.getByText("agent chat messages")).toBeTruthy()
  })

  it("hides the not-covered block when everything is covered", () => {
    mocks.state = graph()
    render(() => <GraphEncryptionPanel kg={() => "user_memories_u1"} />)

    expect(screen.queryByText(/Not covered yet/i)).toBeNull()
  })

  // A failed load must not render as "not encrypted": that reads as a state
  // rather than a failure, and it is the one wrong answer here.
  it("reports a failed load rather than showing a default state", () => {
    mocks.isError = true
    render(() => <GraphEncryptionPanel kg={() => "user_memories_u1"} />)

    expect(screen.getByRole("alert")).toBeTruthy()
    expect(screen.queryByText(/Turn on encryption/i)).toBeNull()
  })

  it("names the size above which encrypted embeddings lose search by meaning", () => {
    mocks.state = graph()
    render(() => <GraphEncryptionPanel kg={() => "user_memories_u1"} />)

    expect(screen.getByText(/10,000 memories/i)).toBeTruthy()
  })
})

describe("GraphEncryptionPanel — the sealed tier offer", () => {
  // An empty list is the server saying the tier is not on offer for this
  // account. Rendering a permanently disabled section with no explanation would
  // be worse than rendering nothing.
  it("hides the sealed tier when the server offers no consequences", () => {
    mocks.state = graph({ sealedTierConsequences: [] })
    render(() => <GraphEncryptionPanel kg={() => "user_memories_u1"} />)

    expect(screen.queryByText(/Seal this graph/i)).toBeNull()
    // The other opt-ins are unaffected — they are not gated. Matched on the
    // heading specifically: the button carries the same words.
    expect(
      screen.getByRole("heading", { name: /Encrypt concept names/i })
    ).toBeTruthy()
  })

  // A graph someone already sealed must keep showing its state even if the
  // offer is later withdrawn, or its owner cannot tell it is sealed — and
  // cannot unseal it.
  it("still shows an already-sealed graph when the offer is withdrawn", () => {
    mocks.state = graph({ tier: "sealed", sealedTierConsequences: [] })
    render(() => <GraphEncryptionPanel kg={() => "user_memories_u1"} />)

    expect(screen.getByText(/This graph is sealed/i)).toBeTruthy()
    expect(
      screen.getByRole("button", { name: /Unseal this graph/i })
    ).toBeTruthy()
  })
})
