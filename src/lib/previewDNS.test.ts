import { describe, expect, it, vi } from "vitest"
import {
  describePreviewDNS,
  type PreviewDNSDeps,
  probePreviewDNS,
  skipReason,
} from "./previewDNS"

const notFound = () =>
  Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" })
const code = (c: string) => Object.assign(new Error(c), { code: c })

/** Deps with instant sleeps and a clock the test drives. */
function deps(over: Partial<PreviewDNSDeps> = {}): PreviewDNSDeps & {
  logs: string[]
} {
  const logs: string[] = []
  let clock = 0
  return {
    logs,
    lookup: vi.fn(async () => {
      throw notFound()
    }),
    authoritative: vi.fn(async () => []),
    // Advancing the clock in sleep is what bounds the loop without real time.
    sleep: vi.fn(async (ms: number) => {
      clock += ms
    }),
    now: () => clock,
    log: (m: string) => logs.push(m),
    ...over,
  }
}

describe("skipReason", () => {
  // new URL("http://[::1]:3400").hostname keeps the brackets, so a literal
  // "::1" comparison misses it and a local run spins for the whole timeout.
  it("skips loopback in every spelling the URL parser produces", () => {
    expect(skipReason("localhost")).toBeTruthy()
    expect(skipReason("127.0.0.1")).toBeTruthy()
    expect(skipReason("[::1]")).toBeTruthy()
    expect(skipReason("::1")).toBeTruthy()
  })

  it("skips anything that cannot be a public record", () => {
    expect(skipReason("192.168.1.50")).toBeTruthy()
    expect(skipReason("ditto.local")).toBeTruthy()
    expect(skipReason("localhost.localdomain")).toBeTruthy()
    expect(skipReason("host-docker-internal")).toBeTruthy()
  })

  it("does not skip a real preview hostname", () => {
    expect(skipReason("be-2651-api.heyditto.ai")).toBeUndefined()
    expect(skipReason("pr-42-api.heyditto.ai")).toBeUndefined()
  })
})

describe("probePreviewDNS", () => {
  it("returns as soon as the name resolves the way fetch will", async () => {
    const d = deps({ lookup: vi.fn(async () => ({ address: "1.2.3.4" })) })
    await expect(
      probePreviewDNS("https://be-1-api.heyditto.ai", d)
    ).resolves.toEqual({
      kind: "resolved",
    })
    expect(d.authoritative).not.toHaveBeenCalled()
  })

  it("never touches the network for a local run", async () => {
    const d = deps()
    const verdict = await probePreviewDNS("http://[::1]:3400", d)
    expect(verdict.kind).toBe("skipped")
    expect(d.lookup).not.toHaveBeenCalled()
  })

  // The case the whole gate exists for: the record is published, and only this
  // runner cannot see it.
  it("calls it a stale cache when the authority has the record", async () => {
    const d = deps({ authoritative: vi.fn(async () => ["104.21.71.156"]) })
    const verdict = await probePreviewDNS(
      "https://be-2651-api.heyditto.ai",
      d,
      25_000
    )
    expect(verdict).toEqual({
      kind: "stale-cache",
      host: "be-2651-api.heyditto.ai",
      addresses: ["104.21.71.156"],
    })
    expect(describePreviewDNS(verdict)).toMatch(/stale NXDOMAIN/)
    expect(describePreviewDNS(verdict)).not.toMatch(/not published/)
  })

  // The path production actually takes: resolveAuthoritatively RETURNS an empty
  // array for a name the authority does not have — it only throws when the
  // question could not be put. A test that makes the dep throw ENOTFOUND
  // exercises a contract the real dep never produces, and left the gate's
  // headline verdict unpinned.
  it("calls it absent when the authority answers with no records", async () => {
    const d = deps({ authoritative: vi.fn(async () => []) })
    const verdict = await probePreviewDNS(
      "https://be-9-api.heyditto.ai",
      d,
      25_000
    )
    expect(verdict).toEqual({ kind: "absent", host: "be-9-api.heyditto.ai" })
    expect(describePreviewDNS(verdict)).toMatch(/not published/)
  })

  // The authority having shown us the record is a fact that stands; a blip on
  // the last poll must not downgrade it to "we could not tell".
  it("keeps an authoritative sighting once it has one", async () => {
    let calls = 0
    const d = deps({
      authoritative: vi.fn(async () => {
        calls += 1
        if (calls === 1) return ["104.21.71.156"]
        throw code("ESERVFAIL")
      }),
    })
    const verdict = await probePreviewDNS(
      "https://be-2651-api.heyditto.ai",
      d,
      25_000
    )
    expect(verdict.kind).toBe("stale-cache")
  })

  // The opposite case: the authority itself says no such name.
  it("calls it absent when the authority also says NXDOMAIN", async () => {
    const d = deps({
      authoritative: vi.fn(async () => {
        throw notFound()
      }),
    })
    const verdict = await probePreviewDNS(
      "https://be-9-api.heyditto.ai",
      d,
      25_000
    )
    expect(verdict).toEqual({ kind: "absent", host: "be-9-api.heyditto.ai" })
    expect(describePreviewDNS(verdict)).toMatch(/not published/)
  })

  // Asserting either conclusion without a second opinion is how the original
  // bug got its confident, wrong message.
  it("refuses to conclude when the authoritative check could not run", async () => {
    const d = deps({
      authoritative: vi.fn(async () => {
        throw code("ESERVFAIL")
      }),
    })
    const verdict = await probePreviewDNS(
      "https://be-9-api.heyditto.ai",
      d,
      25_000
    )
    expect(verdict.kind).toBe("inconclusive")
    const text = describePreviewDNS(verdict) ?? ""
    expect(text).toMatch(/could not run/)
    expect(text).not.toMatch(/not published/)
    expect(text).not.toMatch(/stale NXDOMAIN/)
  })

  // A blip used to cost one account; hard-failing on it would cost all seven.
  it("keeps waiting through transient resolver failures", async () => {
    let calls = 0
    const d = deps({
      lookup: vi.fn(async () => {
        calls += 1
        if (calls < 3) throw code("EAI_AGAIN")
        return { address: "1.2.3.4" }
      }),
    })
    await expect(
      probePreviewDNS("https://be-3-api.heyditto.ai", d, 60_000)
    ).resolves.toEqual({ kind: "resolved" })
    expect(calls).toBe(3)
  })

  it("rethrows a failure that is not a resolver condition", async () => {
    const d = deps({
      lookup: vi.fn(async () => {
        throw code("EPERM")
      }),
    })
    await expect(
      probePreviewDNS("https://be-4-api.heyditto.ai", d, 25_000)
    ).rejects.toThrow()
  })

  it("stops at the deadline instead of looping forever", async () => {
    const d = deps()
    await probePreviewDNS("https://be-5-api.heyditto.ai", d, 25_000)
    // The deadline is checked after an attempt and before sleeping, so a 25s
    // budget with 10s waits sleeps at 0s, 10s and 20s, then breaks at 30s.
    expect(d.sleep).toHaveBeenCalledTimes(3)
    // The bound that actually matters: it never waits more than one interval
    // past the budget it was given.
    expect(d.now()).toBeLessThanOrEqual(25_000 + 10_000)
  })
})
