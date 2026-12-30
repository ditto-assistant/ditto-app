import { describe, expect, it } from "vitest"
import {
  checkSidewaysDrop,
  computeParallelRewire,
  type RewireEdge,
} from "./recipeParallel"

const e = (from: string, to: string, kind = "seq"): RewireEdge => ({
  from,
  to,
  kind: kind as RewireEdge["kind"],
})
// Compact "from>to:kind" set for order-independent assertions.
const set = (edges: RewireEdge[]) =>
  new Set(edges.map((x) => `${x.from}>${x.to}:${x.kind}`))

describe("computeParallelRewire", () => {
  it("forks a node into a linear chain: a→b→c, make c parallel to b", () => {
    // a→b→c: dropping c onto b's row → a forks to {b,c}, both join at... c had
    // no successor, so c just forks from a. b's successor was c; after detaching
    // c, b→(nothing). Result: a→b (parallel), a→c (parallel).
    const out = computeParallelRewire(
      [e("a", "b"), e("b", "c")],
      ["a", "b", "c"],
      "c",
      "b"
    )
    expect(out).not.toBeNull()
    // c detached from b→c; a re-stitched to b's chain; a forks to b and c.
    expect(set(out!)).toEqual(
      set([e("a", "b", "parallel"), e("a", "c", "parallel")])
    )
  })

  it("forks and joins with a shared successor: a→b→d, a→? make c parallel to b (c standalone)", () => {
    // a→b→d and a separate c wired a→c→d. Make c parallel to b: c should fork
    // from a and join at d (same as b).
    const out = computeParallelRewire(
      [e("a", "b"), e("b", "d"), e("a", "c"), e("c", "d")],
      ["a", "b", "c", "d"],
      "c",
      "b"
    )!
    expect(out).not.toBeNull()
    // c keeps forking from a (now parallel) and joining at d; b unchanged fork.
    expect(set(out)).toEqual(
      set([
        e("a", "b", "parallel"),
        e("b", "d", "seq"),
        e("a", "c", "parallel"),
        e("c", "d", "seq"),
      ])
    )
  })

  it("materializes the implicit spine when there are no explicit edges", () => {
    // Linear a,b,c with NO edges → make c parallel to b.
    const out = computeParallelRewire([], ["a", "b", "c"], "c", "b")!
    expect(out).not.toBeNull()
    // spine a→b→c materialized, then c forks from a alongside b.
    expect(set(out)).toEqual(
      set([e("a", "b", "parallel"), e("a", "c", "parallel")])
    )
  })

  it("re-stitches the dragged node's old neighbors so nothing is orphaned", () => {
    // a→b→c→d. Make c parallel to b: c detaches from b→c→d, so b→d is stitched;
    // then c forks from a alongside b and joins at b's successor (now d).
    const out = computeParallelRewire(
      [e("a", "b"), e("b", "c"), e("c", "d")],
      ["a", "b", "c", "d"],
      "c",
      "b"
    )!
    expect(out).not.toBeNull()
    const s = set(out)
    // b's chain stays connected to d, c forks from a and joins d.
    expect(s.has("b>d:seq")).toBe(true) // re-stitched
    expect(s.has("a>b:parallel")).toBe(true)
    expect(s.has("a>c:parallel")).toBe(true)
    expect(s.has("c>d:seq")).toBe(true) // joined at b's successor
    // The old c edges are gone.
    expect(s.has("b>c:seq")).toBe(false)
  })

  it("is a no-op when dropping onto itself", () => {
    expect(
      computeParallelRewire([e("a", "b")], ["a", "b"], "a", "a")
    ).toBeNull()
  })

  it("is a no-op when the target is the entry node (no predecessor to fork)", () => {
    // Make b parallel to a (the entry). a has no predecessor → can't fork.
    expect(
      computeParallelRewire([e("a", "b")], ["a", "b"], "b", "a")
    ).toBeNull()
  })

  it("leaves loop_back edges untouched", () => {
    // a→b, b→a loop_back(cap), b→c. Make c parallel to b.
    const out = computeParallelRewire(
      [e("a", "b"), e("b", "a", "loop_back"), e("b", "c")],
      ["a", "b", "c"],
      "c",
      "b"
    )!
    expect(out).not.toBeNull()
    // the loop_back survives.
    expect(set(out).has("b>a:loop_back")).toBe(true)
  })
})

describe("checkSidewaysDrop (DITTO-4966)", () => {
  const check = (
    edges: RewireEdge[],
    dragged: string,
    target: string,
    kinds: Record<string, string> = {}
  ) => checkSidewaysDrop(edges, dragged, target, (k) => kinds[k] ?? "agentic")
  const refused = (key: string) => ({ ok: false, reason: "conditional", key })

  // a → r (router) → b always, or c on a condition.
  const branched = [e("a", "r"), e("r", "b"), e("r", "c", "branch")]
  const router = { r: "router" }

  it("allows it in a plain chain", () => {
    expect(check([e("a", "b"), e("b", "c")], "c", "b")).toEqual({ ok: true })
  })

  it("refuses beside a step that has a condition, and moving that step", () => {
    const free = [...branched, e("a", "x")]
    expect(check(free, "x", "c", router)).toEqual(refused("c"))
    expect(check(branched, "b", "c", router)).toEqual(refused("b"))
    expect(check(branched, "c", "r", router)).toEqual(refused("c"))
    expect(check(free, "x", "r", router)).toEqual(refused("r"))
  })

  it("refuses moving a step into or out of a loop", () => {
    const loop = [
      e("a", "b"),
      e("b", "c"),
      e("c", "d"),
      e("d", "x"),
      e("c", "b", "loop_back"),
    ]
    expect(check(loop, "c", "d")).toEqual(refused("c"))
    expect(check(loop, "x", "c")).toEqual(refused("c"))
    expect(check(loop, "x", "d")).toEqual({ ok: true })
  })

  it("refuses the first step of a loop beside its last one", () => {
    expect(
      check(
        [e("a", "r"), e("r", "b"), e("b", "c"), e("b", "a", "loop_back")],
        "a",
        "b",
        router
      )
    ).toEqual(refused("a"))
  })

  it("refuses moving a step after a condition that reads its result", () => {
    const edges = [e("a", "r"), e("r", "b"), e("b", "c"), e("c", "d")]
    const kindOf = (k: string) => (k === "r" ? "router" : "agentic")
    const reads = [{ step: "r", producer: "a" }]
    // Names the step that holds the condition: that is what has to change.
    expect(checkSidewaysDrop(edges, "a", "c", kindOf, reads)).toEqual(
      refused("r")
    )
    expect(checkSidewaysDrop(edges, "d", "c", kindOf, reads)).toEqual({
      ok: true,
    })
  })

  it("isn't offered beside the first step", () => {
    const chain = [e("a", "b"), e("b", "c")]
    expect(check(chain, "b", "a")).toEqual({ ok: false, reason: "never" })
    expect(check(chain, "a", "b")).toEqual({ ok: false, reason: "never" })
  })

  it("puts a step beside the one right after it", () => {
    const chain = [e("a", "b"), e("b", "c"), e("c", "d")]
    expect(check(chain, "b", "c")).toEqual({ ok: true })
    expect(
      set(computeParallelRewire(chain, ["a", "b", "c", "d"], "b", "c")!)
    ).toEqual(
      set([
        e("a", "b", "parallel"),
        e("a", "c", "parallel"),
        e("b", "d"),
        e("c", "d"),
      ])
    )
  })
})
