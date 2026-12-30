import { describe, expect, it } from "vitest"
import type { EdgeKind } from "@/api/recipes"
import { parallelNote, planParallel } from "./recipeParallelPlan"

type Edge = { from: string; to: string; kind: EdgeKind }
const e = (from: string, to: string, kind: EdgeKind = "seq"): Edge => ({
  from,
  to,
  kind,
})
const plan = (
  edges: Edge[],
  from: string,
  to: string,
  kinds: Record<string, string> = {}
) => planParallel(edges, from, to, (key) => kinds[key] ?? "agentic", e)
const edgesOf = (p: ReturnType<typeof plan>) =>
  p.ok ? p.edges.map((x) => `${x.from}>${x.to}:${x.kind}`).sort() : p.reason

describe("planParallel (DITTO-4963)", () => {
  it("stops the step waiting for the one it now runs beside", () => {
    const p = plan([e("a", "b"), e("b", "c")], "a", "c")
    expect(edgesOf(p)).toEqual(["a>b:parallel", "a>c:parallel"])
    expect(p).toMatchObject({ freedFrom: ["b"], alongside: ["b"] })
  })

  it("joins the paths at the step that comes next", () => {
    expect(
      edgesOf(plan([e("a", "b"), e("b", "c"), e("c", "d")], "a", "c"))
    ).toEqual(["a>b:parallel", "a>c:parallel", "b>d:seq", "c>d:seq"])
  })

  it("keeps the order of a longer path beside it", () => {
    expect(
      edgesOf(
        plan([e("a", "b"), e("b", "x"), e("x", "c"), e("c", "d")], "a", "c")
      )
    ).toEqual(["a>b:parallel", "a>c:parallel", "b>x:seq", "c>d:seq", "x>d:seq"])
  })

  it("mends a Parallel connection that still waits", () => {
    expect(
      edgesOf(
        plan([e("a", "b"), e("b", "c"), e("a", "c", "parallel")], "a", "c")
      )
    ).toEqual(["a>b:parallel", "a>c:parallel"])
  })

  it("keeps connections from steps that don't follow the first one", () => {
    const p = plan(
      [e("s", "a"), e("s", "q"), e("a", "b"), e("q", "c")],
      "a",
      "c"
    )
    expect(edgesOf(p)).toEqual([
      "a>b:parallel",
      "a>c:parallel",
      "q>c:seq",
      "s>a:seq",
      "s>q:seq",
    ])
    expect(p).toMatchObject({ freedFrom: [] })
  })

  it("isn't offered backwards or from a step that picks one path", () => {
    expect(edgesOf(plan([e("a", "b"), e("b", "c")], "c", "a"))).toBe("never")
    expect(
      edgesOf(plan([e("a", "b"), e("b", "c")], "a", "c", { a: "router" }))
    ).toBe("never")
  })

  it("needs another step to run beside", () => {
    expect(edgesOf(plan([e("a", "b"), e("b", "c")], "a", "b"))).toBe("alone")
  })

  it("never cuts a condition or a loop", () => {
    const chain = [e("a", "b"), e("b", "c"), e("c", "d")]
    expect(edgesOf(plan(chain, "a", "c", { b: "router" }))).toBe("conditional")
    expect(edgesOf(plan(chain, "a", "c", { c: "decision" }))).toBe(
      "conditional"
    )
    for (const loop of [e("b", "a", "loop_back"), e("c", "b", "loop_back")])
      expect(edgesOf(plan([...chain, loop], "a", "c"))).toBe("conditional")
  })

  it("won't check a step's condition before the result it reads", () => {
    const edges = [e("a", "b"), e("b", "c")]
    const withRead = (producer: string) =>
      edgesOf(
        planParallel(edges, "a", "c", () => "agentic", e, [
          { step: "c", producer },
        ])
      )
    expect(withRead("b")).toBe("conditional")
    expect(withRead("a")).toEqual(["a>b:parallel", "a>c:parallel"])
  })

  it("says what will change before it does", () => {
    const t = (s: string, v: Record<string, unknown> = {}) =>
      s.replace(/\{\{(\w+)\}\}/g, (_, k) => String(v[k]))
    const note = (from: string, to: string) =>
      parallelNote(
        plan([e("a", "b"), e("b", "c")], from, to),
        from,
        to,
        (k) => k.toUpperCase(),
        t as never
      )
    expect(note("a", "c")).toBe(
      "C starts right after A, without waiting for B."
    )
    expect(note("a", "b")).toBe(
      "No other step after A can run at the same time."
    )
  })
})
