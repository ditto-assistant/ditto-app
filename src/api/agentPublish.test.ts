import { describe, expect, it } from "vitest"
import {
  AgentPublishResponseSchema,
  agentPublishUrl,
  publishRefusal,
} from "@/api/agentPublish"
import {
  earningDirection,
  PeerEarningsResponseSchema,
  PeerEarningEntrySchema,
} from "@/api/peerEarnings"
import { DittoBackendError } from "@/types/errors"

const price = (credits: number, usd: string, label: string) => ({
  fee_credits: credits,
  fee_usd: usd,
  fee_label: label,
})

describe("AgentPublishResponseSchema", () => {
  it("parses the contract's GET answer", () => {
    const parsed = AgentPublishResponseSchema.parse({
      available: true,
      settings: {
        public: true,
        public_name: "Travel agent",
        public_description: "Plans trips.",
        shared_note: "Public plans only.",
        public_fee: price(1_000_000, "$0.001", "1,000,000 credits (≈ $0.001)"),
        friend_fee: price(0, "$0.00", "Free"),
        talk_url: "https://app.heyditto.ai/talk/@peyton/agent_main",
        share_url: "https://share.heyditto.ai/@peyton",
      },
      max_fee_credits: 100_000_000_000,
      needs_username: false,
    })
    expect(parsed.settings?.public_fee.fee_credits).toBe(1_000_000)
    expect(parsed.settings?.talk_url).toContain("/talk/@peyton/agent_main")
    expect(parsed.max_fee_credits).toBe(100_000_000_000)
  })

  it("accepts available:false with no settings", () => {
    const parsed = AgentPublishResponseSchema.parse({ available: false })
    expect(parsed.available).toBe(false)
    expect(parsed.settings).toBeUndefined()
    expect(parsed.needs_username).toBe(false)
  })

  it("defaults the optional text fields", () => {
    const parsed = AgentPublishResponseSchema.parse({
      available: true,
      settings: { public: false, public_fee: price(0, "$0.00", "Free") },
    })
    expect(parsed.settings).toMatchObject({
      public_name: "",
      public_description: "",
      shared_note: "",
      talk_url: "",
      share_url: "",
    })
  })
})

describe("agentPublishUrl", () => {
  it("escapes the agent id", () => {
    expect(agentPublishUrl("main")).toBe("/api/v5/chat-agents/main/publish")
    expect(agentPublishUrl("a/b")).toBe("/api/v5/chat-agents/a%2Fb/publish")
  })
})

describe("publishRefusal", () => {
  const refusal = (status: number, code: string, extra = {}) =>
    new DittoBackendError({ status, message: "detail", code, ...extra })

  it("points a peer_publish_invalid at its field", () => {
    expect(
      publishRefusal(
        refusal(400, "peer_publish_invalid", { field: "public_fee_credits" })
      )
    ).toEqual({ kind: "field", field: "public_fee_credits" })
    expect(
      publishRefusal(
        refusal(400, "peer_publish_invalid", {
          fields: { public_name: "too long" },
        })
      )
    ).toEqual({ kind: "field", field: "public_name" })
  })

  it("reads an unknown or missing field as the whole form", () => {
    expect(
      publishRefusal(refusal(400, "peer_publish_invalid", { field: "nope" }))
    ).toEqual({ kind: "field", field: undefined })
    expect(publishRefusal(refusal(400, "peer_publish_invalid"))).toEqual({
      kind: "field",
      field: undefined,
    })
  })

  it("reads the other contract codes and ignores the rest", () => {
    expect(publishRefusal(refusal(409, "peer_publish_needs_username"))).toEqual(
      { kind: "needs_username" }
    )
    expect(publishRefusal(refusal(403, "peer_publish_unavailable"))).toEqual({
      kind: "unavailable",
    })
    expect(publishRefusal(refusal(500, "internal"))).toBeUndefined()
    expect(publishRefusal(new Error("boom"))).toBeUndefined()
  })
})

describe("PeerEarningsResponseSchema", () => {
  it("parses entries and keeps an unknown kind", () => {
    const parsed = PeerEarningsResponseSchema.parse({
      balance_effect: {
        earned: price(2_000_000, "$0.002", "2,000,000 credits (≈ $0.002)"),
        spent: price(0, "$0.00", "Free"),
      },
      entries: [
        {
          at: "2026-11-17T16:00:00Z",
          kind: "fee_earned",
          direction: "in",
          credits: 1_000_000,
          price: price(1_000_000, "$0.001", "1,000,000 credits (≈ $0.001)"),
          label: "Earned from @alice messaging Travel agent",
          agent: "Travel agent",
          counterparty: "@alice",
        },
        {
          at: "2026-11-17T16:01:00Z",
          kind: "something_new",
          direction: "out",
          credits: 1,
          price: price(1, "$0.000000001", "1 credit"),
          label: "x",
        },
      ],
    })
    expect(parsed.entries[0]!.at).toBeInstanceOf(Date)
    expect(parsed.entries[1]!.kind).toBe("something_new")
    expect(parsed.entries[1]!.agent).toBe("")
  })

  it("defaults a missing entry list", () => {
    const parsed = PeerEarningsResponseSchema.parse({
      balance_effect: {
        earned: price(0, "$0.00", "Free"),
        spent: price(0, "$0.00", "Free"),
      },
    })
    expect(parsed.entries).toEqual([])
  })
})

describe("earningDirection", () => {
  it("follows the backend's direction, which a refund needs", () => {
    // A refund goes either way, so only the backend can say which.
    expect(earningDirection({ direction: "in" })).toBe("in")
    expect(earningDirection({ direction: "out" })).toBe("out")
  })

  it("refuses an entry without a direction instead of guessing its sign", () => {
    const entry = {
      at: "2026-11-17T16:00:00Z",
      kind: "turn_refund",
      credits: 1,
      price: { fee_credits: 1, fee_usd: "", fee_label: "1 credit" },
      label: "Refund",
    }
    expect(PeerEarningEntrySchema.safeParse(entry).success).toBe(false)
    expect(
      PeerEarningEntrySchema.safeParse({ ...entry, direction: "in" }).success
    ).toBe(true)
  })
})
