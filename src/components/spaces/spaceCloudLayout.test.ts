import { describe, expect, it } from "vitest"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  cloudGroups,
  layoutCloud,
  layoutMatches,
  neighbourInDirection,
  nestingLines,
  PITCH,
  type Point,
  searchCloud,
  spaceInitials,
} from "./spaceCloudLayout"

function graph(
  alias: string,
  overrides: Partial<AccessibleKnowledgeGraph> = {}
): AccessibleKnowledgeGraph {
  return {
    alias,
    kgID: `app_${alias}`,
    isMain: false,
    isCompanyMain: false,
    appID: alias,
    graphSlug: alias,
    mode: "personal",
    role: "owner",
    owned: true,
    canRead: true,
    canWrite: true,
    name: alias,
    ...overrides,
  }
}

const company = (
  path: string,
  slug = "acme",
  overrides: Partial<AccessibleKnowledgeGraph> = {}
) =>
  graph(path ? `${slug}/${path}` : slug, {
    mode: "company",
    owned: false,
    companyID: slug,
    companySlug: slug,
    companyName: slug.toUpperCase(),
    isCompanyMain: !path,
    graphPath: path,
    name: path.split("/").pop() || slug,
    ...overrides,
  })

const main = graph("main", { kgID: "", isMain: true, name: "" })

const small = [main, graph("work"), graph("trees")]
const large = [
  main,
  ...Array.from({ length: 6 }, (_, index) => graph(`own-${index}`)),
  company(""),
  company("ditto"),
  ...Array.from({ length: 8 }, (_, index) => company(`ditto/part-${index}`)),
  company("ditto/part-0/deep"),
  company("ditto/part-0/deep/deeper"),
  ...Array.from({ length: 6 }, (_, index) => company(`team-${index}`)),
  company("", "harbor"),
  company("clients", "harbor"),
  ...Array.from({ length: 4 }, (_, index) =>
    company(`clients/client-${index}`, "harbor")
  ),
  ...Array.from({ length: 5 }, (_, index) =>
    graph(`shared-${index}`, { mode: "shared", owned: false })
  ),
  ...Array.from({ length: 4 }, (_, index) =>
    graph(`@reader-${index}`, {
      mode: "shared",
      owned: false,
      canWrite: false,
    })
  ),
]
const huge = [
  main,
  ...Array.from({ length: 420 }, (_, index) => graph(`own-${index}`)),
]

const closest = (places: Map<string, Point>) => {
  const points = [...places.values()]
  let least = Infinity
  for (let a = 0; a < points.length; a++)
    for (let b = a + 1; b < points.length; b++)
      least = Math.min(
        least,
        Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1])
      )
  return least
}

describe("layoutCloud", () => {
  it.each([
    ["3 Spaces", small],
    ["40 Spaces in five groups", large],
    ["421 Spaces", huge],
  ])("gives every one of %s its own place", (_name, graphs) => {
    const { places } = layoutCloud(cloudGroups(graphs), 1.4)
    expect(places.size).toBe(graphs.length)
    expect(closest(places)).toBeGreaterThanOrEqual(PITCH - 0.001)
  })

  it("keeps groups apart", () => {
    const groups = cloudGroups(large)
    const { places } = layoutCloud(groups, 0.7)
    const group = new Map(
      groups.flatMap((entry) =>
        entry.spaces.map((space) => [space.id, entry.key] as const)
      )
    )
    for (const [a, first] of places)
      for (const [b, second] of places)
        if (group.get(a) !== group.get(b))
          expect(
            Math.hypot(first[0] - second[0], first[1] - second[1])
          ).toBeGreaterThan(PITCH * 1.4)
  })

  it("names the groups only when there is more than one", () => {
    expect(layoutCloud(cloudGroups(small), 1).headings).toEqual([])
    expect(layoutCloud(cloudGroups(large), 1).headings).toHaveLength(5)
  })

  it("lets the arrow keys reach every Space", () => {
    for (const aspect of [0.6, 1.4]) {
      const { places } = layoutCloud(cloudGroups(large), aspect)
      const reached = new Set(["main"])
      const waiting = ["main"]
      while (waiting.length) {
        const from = waiting.pop()!
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const next = neighbourInDirection(places, from, dx, dy)
          if (next && !reached.has(next)) {
            reached.add(next)
            waiting.push(next)
          }
        }
      }
      expect(reached.size).toBe(large.length)
    }
  })
})

describe("cloudGroups", () => {
  it("puts Personal Space with the person's own Spaces, and lists each once", () => {
    const provisioned = graph("weather", { canWrite: false })
    const groups = cloudGroups([main, graph("work"), provisioned])
    expect(groups).toHaveLength(1)
    expect(groups[0].spaces.map((space) => space.id)).toEqual([
      "main",
      "work",
      "weather",
    ])
  })

  it("finds the nearest ancestor the person can open", () => {
    const [group] = cloudGroups([
      company(""),
      company("ditto"),
      company("ditto/hidden/leaf"),
    ])
    const leaf = group.spaces.find((space) => space.name === "leaf")
    expect(leaf).toMatchObject({
      parentId: "acme/ditto",
      parentPath: "ditto / hidden",
    })
  })
})

describe("nestingLines", () => {
  const spaces = cloudGroups(large).flatMap((group) => group.spaces)

  it("runs up to the top and down one level", () => {
    expect(nestingLines(spaces, "acme/ditto/part-0/deep")).toEqual([
      ["acme/ditto/part-0/deep", "acme/ditto/part-0"],
      ["acme/ditto/part-0", "acme/ditto"],
      ["acme/ditto/part-0/deep/deeper", "acme/ditto/part-0/deep"],
    ])
  })

  it("never draws a link that is not nesting", () => {
    // In the same organization, but not inside its main Space.
    expect(nestingLines(spaces, "acme")).toEqual([])
    expect(nestingLines(spaces, "acme/team-1")).toEqual([])
    expect(nestingLines(spaces, "main")).toEqual([])
    expect(nestingLines(spaces, undefined)).toEqual([])
  })
})

describe("searchCloud", () => {
  const find = (query: string) =>
    searchCloud(
      cloudGroups([
        main,
        graph("notes", { name: "Team notes" }),
        graph("steam", { name: "Steam" }),
        graph("teamwork", { name: "Teamwork" }),
        company("ditto"),
        company("ditto/subnet"),
      ]),
      query
    ).map((space) => space.name)

  it("puts the start of a name first, then of a word, then anywhere", () => {
    expect(find("team")).toEqual(["Team notes", "Teamwork", "Steam"])
    expect(find("notes")).toEqual(["Team notes"])
  })

  it("finds nested Spaces by their path and organization", () => {
    expect(find("ditto")).toEqual(["ditto", "subnet"])
    expect(find("acme")).toEqual(["ditto", "subnet"])
    expect(find("nothing here")).toEqual([])
  })

  it("lays the best match in the middle", () => {
    const matches = searchCloud(cloudGroups(large), "part")
    const places = layoutMatches(matches)
    expect(places.get(matches[0].id)).toEqual([0, 0])
    expect(closest(places)).toBeGreaterThanOrEqual(PITCH - 0.001)
  })
})

it("shortens names to two letters", () => {
  expect(spaceInitials("Ada's notes")).toBe("AN")
  expect(spaceInitials("ditto")).toBe("Di")
  expect(spaceInitials("Browser egress QA")).toBe("BE")
  expect(spaceInitials("東京 旅行")).toBe("東旅")
  expect(spaceInitials("🌲")).toBe("?")
})
