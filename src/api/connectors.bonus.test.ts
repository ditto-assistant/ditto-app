import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  ConnectorListSchema,
  ConnectOutcomeSchema,
  listConnectors,
} from "./connectors"

const fetchDittoAPIMock = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPI: fetchDittoAPIMock }))

const catalogEntry = (id: string) => ({
  id,
  name: id,
  authKind: "phone",
})

beforeEach(() => fetchDittoAPIMock.mockReset())

describe("chat app connection bonus wire shape (DITTO-1070)", () => {
  it("copies each provider's offer onto its catalog entry", async () => {
    fetchDittoAPIMock.mockResolvedValue({
      ok: ConnectorListSchema.parse({
        connectors: [catalogEntry("telegram"), catalogEntry("slack")],
        connectionBonuses: { telegram: 1_000_000_000 },
      }),
    })
    const result = await listConnectors()
    if (result.err) throw result.err
    expect(result.ok.map((c) => [c.id, c.connectionBonus] as const)).toEqual([
      ["telegram", 1_000_000_000],
      ["slack", 0],
    ])
  })

  it("tolerates a backend that sends no bonus fields", () => {
    const list = ConnectorListSchema.parse({
      connectors: [catalogEntry("telegram")],
    })
    expect(list.connectionBonuses).toEqual({})
    expect(list.connectors[0].connectionBonus).toBe(0)
    expect(ConnectOutcomeSchema.parse({}).connectionBonus).toBe(0)
    expect(
      ConnectOutcomeSchema.parse({ connectionBonus: 1_000_000_000 })
        .connectionBonus
    ).toBe(1_000_000_000)
  })
})

describe("connection bonus amounts are never negative", () => {
  it("rejects a negative granted or offered bonus at the boundary", () => {
    expect(
      ConnectOutcomeSchema.safeParse({ connectionBonus: -1 }).success
    ).toBe(false)
    expect(
      ConnectorListSchema.safeParse({
        connectors: [catalogEntry("telegram")],
        connectionBonuses: { telegram: -1 },
      }).success
    ).toBe(false)
  })
})
