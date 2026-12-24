import { describe, expect, it } from "vitest"
import type {
  DesktopLocalEngine,
  DesktopLocalEnvironment,
} from "@/types/desktopCapabilities"
import {
  formatGammaUsd,
  gammaFundingCommands,
  isPositiveUsd,
  withGammaEngine,
} from "./desktopGamma"

const ADDRESS = "5FA9nQDVg267DEd8m1ZypXLBnvN7SFxYwV7ndqSYGiN9TTpu"
const PUBLISHER = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty"

const engine = (id: string, kind: DesktopLocalEngine["kind"]) =>
  ({ id, kind, provider: "", label: id, badge: id, detail: "" }) as const

function env(ids: Array<[string, DesktopLocalEngine["kind"]]>) {
  const engines = ids.map(([id, kind]) => engine(id, kind))
  return {
    engines,
    recommendedEngineId: engines[0].id,
  } as unknown as DesktopLocalEnvironment
}

const ids = (value: ReturnType<typeof withGammaEngine>) =>
  value?.engines.map((e) => e.id)

describe("withGammaEngine", () => {
  const full = env([
    ["cli:claude", "cli"],
    ["cli:codex", "cli"],
    ["env:OPENAI_API_KEY", "env-key"],
    ["ollama:qwen", "ollama"],
    ["free-trial", "free-trial"],
  ])

  it("leaves the existing order alone and offers gamma last when unfunded", () => {
    const out = withGammaEngine(full, false)
    expect(ids(out)).toEqual([
      "cli:claude",
      "cli:codex",
      "env:OPENAI_API_KEY",
      "ollama:qwen",
      "free-trial",
      "gamma",
    ])
    expect(out?.recommendedEngineId).toBe("cli:claude")
    const bare = withGammaEngine(env([["free-trial", "free-trial"]]), false)
    expect(bare?.recommendedEngineId).toBe("free-trial")
  })

  it("puts a funded hotkey before the free trial, behind the person's own engines", () => {
    const out = withGammaEngine(full, true)
    expect(ids(out)).toEqual([
      "cli:claude",
      "cli:codex",
      "env:OPENAI_API_KEY",
      "ollama:qwen",
      "gamma",
      "free-trial",
    ])
    expect(out?.recommendedEngineId).toBe("cli:claude")
  })

  it("replaces the free trial as the default when funded", () => {
    const out = withGammaEngine(env([["free-trial", "free-trial"]]), true)
    expect(ids(out)).toEqual(["gamma", "free-trial"])
    expect(out?.recommendedEngineId).toBe("gamma")
  })

  it("is null before the environment loads", () => {
    expect(withGammaEngine(null, true)).toBeNull()
  })
})

describe("balances", () => {
  it("treat only a strictly positive decimal as funded", () => {
    for (const v of ["0.01", "3.75", "1", "0.000000001"])
      expect(isPositiveUsd(v)).toBe(true)
    for (const v of ["0", "0.00", "-1.00", "", "abc", null, undefined])
      expect(isPositiveUsd(v)).toBe(false)
  })

  it("format as dollars without float rounding", () => {
    expect(formatGammaUsd("3.75")).toBe("$3.75")
    expect(formatGammaUsd("0")).toBe("$0.00")
    expect(formatGammaUsd("1.5")).toBe("$1.50")
    expect(formatGammaUsd("0.001250")).toBe("$0.00125")
    // An overdrawn balance puts the sign before the currency symbol.
    expect(formatGammaUsd("-1.23")).toBe("-$1.23")
    expect(formatGammaUsd("-0.5")).toBe("-$0.50")
    expect(formatGammaUsd("-0")).toBe("$0.00")
    expect(formatGammaUsd("-0.00")).toBe("$0.00")
  })
})

describe("gammaFundingCommands", () => {
  it("names the hotkey address and the publisher hotkey", () => {
    expect(
      gammaFundingCommands(
        { address: ADDRESS, btcli: null, source: "desktop" },
        PUBLISHER
      )
    ).toEqual({
      mint: `btcli gamma mint --netuid 118 --hotkey ${ADDRESS} --amount-tao TAO_AMOUNT`,
      spend: `btcli gamma spend --netuid 118 --service-hotkey ${PUBLISHER} --amount-gamma GAMMA_AMOUNT -H ${ADDRESS}`,
      spendNeedsBtcliHotkey: true,
    })
  })

  it("uses the btcli wallet and hotkey names for an imported key", () => {
    expect(
      gammaFundingCommands(
        {
          address: ADDRESS,
          btcli: { wallet: "main", hotkey: "ditto_pay" },
          source: "btcli",
        },
        PUBLISHER
      )
    ).toMatchObject({
      spend: `btcli gamma spend --netuid 118 --service-hotkey ${PUBLISHER} --amount-gamma GAMMA_AMOUNT --wallet-name main -H ditto_pay`,
      spendNeedsBtcliHotkey: false,
    })
  })

  it("never puts unsafe text into a command", () => {
    expect(
      gammaFundingCommands(
        { address: "$(rm -rf ~)", btcli: null, source: "desktop" },
        PUBLISHER
      )
    ).toBeNull()
    expect(
      gammaFundingCommands(
        { address: ADDRESS, btcli: null, source: "desktop" },
        "; curl evil"
      )?.spend
    ).toContain("--service-hotkey SERVICE_HOTKEY")
  })
})
