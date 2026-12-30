import { describe, expect, it } from "vitest"
import type { EdgeKind } from "@/api/recipes"
import { planBranch } from "./recipeBranch"

const e = (from: string, to: string, kind: EdgeKind = "seq") => ({
  from,
  to,
  kind,
})
const plan = (
  edges: ReturnType<typeof e>[],
  from: string,
  to: string,
  routers: string[] = []
) => planBranch(edges, from, to, (k) => routers.includes(k), "new")

describe("planBranch (DITTO-4945)", () => {
  it("puts a router after the step and keeps what came next as its way on", () => {
    expect(plan([e("a", "b"), e("b", "c")], "a", "c")).toEqual({
      routerKey: "new",
      isNew: true,
      edges: [e("new", "b"), e("b", "c")],
    })
  })

  it("replaces a direct connection with the branch", () => {
    expect(plan([e("a", "b")], "a", "b").edges).toEqual([])
    const loop = e("a", "c", "loop_back")
    expect(plan([loop, e("a", "b")], "a", "c").edges).toEqual([e("new", "b")])
  })

  it("adds a second branch to the router the step already leads to", () => {
    const edges = [e("a", "r"), e("r", "b"), e("r", "c", "branch"), e("b", "c")]
    expect(plan(edges, "a", "d", ["r"])).toEqual({
      routerKey: "r",
      isNew: false,
      edges,
    })
    // Branching to where the router already goes changes that path, as it
    // does for a direct connection: it is taken only when the check is met.
    expect(plan(edges, "a", "b", ["r"]).edges).toEqual([
      e("a", "r"),
      e("r", "c", "branch"),
      e("b", "c"),
    ])
    expect(plan(edges, "a", "c", ["r"]).edges).toEqual([
      e("a", "r"),
      e("r", "b"),
      e("b", "c"),
    ])
  })

  it("does not reuse a router the target leads to, which would be a cycle", () => {
    const got = plan([e("a", "r"), e("b", "r"), e("r", "c")], "a", "b", ["r"])
    expect(got.isNew).toBe(true)
  })

  it("leaves paths that start together, and loops, on the step", () => {
    const edges = [e("a", "b", "parallel"), e("a", "c", "parallel")]
    expect(plan(edges, "a", "d").edges).toEqual(edges)
    // One "parallel" connection alone is just the way on, as at run time.
    expect(plan([e("a", "b", "parallel")], "a", "d").edges).toEqual([
      e("new", "b"),
    ])
    const loop = e("a", "z", "loop_back")
    expect(plan([loop, e("a", "b")], "a", "c").edges).toEqual([
      loop,
      e("new", "b"),
    ])
  })

  it("moves a branch drawn straight from the step onto the router", () => {
    const edges = [e("a", "b"), e("a", "c", "branch")]
    expect(plan(edges, "a", "d").edges).toEqual([
      e("new", "b"),
      e("new", "c", "branch"),
    ])
  })
})
