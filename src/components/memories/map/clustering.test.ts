import { describe, expect, it } from "vitest"
import Graph from "graphology"
import { NEUTRAL_NODE_COLOR } from "./colors"
import { rankRegions } from "./clustering"

describe("rankRegions", () => {
  it("falls back to small topic regions instead of rendering every node neutral", () => {
    const graph = new Graph({ type: "undirected" })
    graph.addNode("a", { community: 0, label: "a" })
    graph.addNode("b", { community: 0, label: "b" })
    graph.addNode("c", { community: 1, label: "c" })
    graph.addNode("d", { community: 1, label: "d" })

    const regions = rankRegions(
      graph,
      new Map([
        [0, ["a", "b"]],
        [1, ["c", "d"]],
      ]),
      8,
      (id) => id
    )

    expect(regions).toHaveLength(2)
    expect(graph.getNodeAttribute("a", "regionColor")).not.toBe(
      NEUTRAL_NODE_COLOR
    )
    expect(graph.getNodeAttribute("c", "regionColor")).not.toBe(
      NEUTRAL_NODE_COLOR
    )
  })
})
