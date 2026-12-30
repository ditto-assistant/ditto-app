import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  companyGraphParentPath,
  companyGraphPath,
  groupGraphSwitcherGraphs,
} from "@/components/graphSwitcherGraphs"
import { workspaceLabel } from "@/hooks/useWorkspaceDirectory"

/** The app's own accent colours (PIXEL_PALETTES), without its rendering code. */
const MAIN_COLOR = "#44D7DF"
const COLORS = [
  "#41D484",
  "#EEBA43",
  "#EB7B62",
  "#9B7DF2",
  "#5AA8F5",
  "#EC78AE",
  "#A4B4C7",
]

export interface CloudSpace {
  /** The alias, which is what a switch writes to the address. */
  id: string
  name: string
  /** What comes before the name, "Inside a / b" without the first word. */
  parentPath: string
  /** The nearest Space this one is nested in, when the caller can open it. */
  parentId?: string
  /** The Space this one sits beside in the cloud: its parent, or else the
      organization's own Space. Only a layout hint, never drawn. */
  anchorId?: string
  groupKey: string
  color: string
  initials: string
  graph: AccessibleKnowledgeGraph
}

export interface CloudGroup {
  key: string
  label: string
  kind: "personal" | "company" | "shared" | "subscribed"
  /** Parents come before what is nested in them. */
  spaces: CloudSpace[]
}

export function spaceInitials(name: string): string {
  const words = name
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .split(" ")
    .filter(Boolean)
  const letters =
    words.length > 1
      ? [...words[0]].slice(0, 1).concat([...words[1]].slice(0, 1))
      : [...(words[0] ?? "?")].slice(0, 2)
  const text = letters.join("")
  return words.length > 1
    ? text.toUpperCase()
    : text.charAt(0).toUpperCase() + text.slice(1)
}

/** The same Space keeps its colour across visits and as others come and go. */
function spaceColor(graph: AccessibleKnowledgeGraph): string {
  if (graph.isMain) return MAIN_COLOR
  let hash = 0
  for (const char of graph.kgID || graph.alias)
    hash = (Math.imul(hash, 31) + (char.codePointAt(0) ?? 0)) >>> 0
  return COLORS[hash % COLORS.length]
}

export function cloudGroups(
  graphs: readonly AccessibleKnowledgeGraph[]
): CloudGroup[] {
  const groups: CloudGroup[] = []
  // A read-only Space of the person's own is both theirs and subscribed.
  const seen = new Set<string>()
  for (const source of groupGraphSwitcherGraphs(graphs)) {
    // Personal Space and the person's other own Spaces are one cloud.
    const kind = source.kind === "main" ? "personal" : source.kind
    let group = groups.find(
      (candidate) => kind === "personal" && candidate.kind === "personal"
    )
    if (!group) {
      group = {
        key: kind === "personal" ? "personal" : source.key,
        label: source.label,
        kind,
        spaces: [],
      }
      groups.push(group)
    }
    const byPath = new Map<string, AccessibleKnowledgeGraph>()
    for (const graph of source.items) {
      const path = companyGraphPath(graph)
      if (path) byPath.set(path, graph)
    }
    const root = source.items.find((graph) => graph.isCompanyMain)
    const ordered = root
      ? [root, ...source.items.filter((graph) => graph !== root)]
      : source.items
    for (const graph of ordered) {
      if (seen.has(graph.alias)) continue
      seen.add(graph.alias)
      const segments = companyGraphPath(graph).split("/").filter(Boolean)
      let parent: AccessibleKnowledgeGraph | undefined
      while (!parent && segments.length > 1) {
        segments.pop()
        parent = byPath.get(segments.join("/"))
      }
      const name = workspaceLabel(graph)
      group.spaces.push({
        id: graph.alias,
        name,
        parentPath: companyGraphParentPath(graph),
        parentId: parent?.alias,
        anchorId:
          parent?.alias ?? (root && root !== graph ? root.alias : undefined),
        groupKey: group.key,
        color: spaceColor(graph),
        initials: spaceInitials(name),
        graph,
      })
    }
  }
  return groups.filter((group) => group.spaces.length)
}

/** 0 is the best match; undefined is no match. */
function matchRank(
  space: CloudSpace,
  organization: string,
  query: string
): number | undefined {
  const name = space.name.toLowerCase()
  if (name.startsWith(query)) return 0
  if (name.split(/[\s/_-]+/).some((word) => word.startsWith(query))) return 1
  if (name.includes(query)) return 2
  if (space.id.toLowerCase().includes(query)) return 3
  if (`${space.parentPath} ${organization}`.toLowerCase().includes(query))
    return 4
  return undefined
}

export function searchCloud(
  groups: readonly CloudGroup[],
  query: string
): CloudSpace[] {
  const wanted = query.trim().toLowerCase()
  if (!wanted) return groups.flatMap((group) => group.spaces)
  return groups
    .flatMap((group) =>
      group.spaces.map((space) => ({
        space,
        // "sub" is not a search for everything subscribed.
        rank: matchRank(
          space,
          group.kind === "company" ? group.label : "",
          wanted
        ),
      }))
    )
    .filter(
      (match): match is { space: CloudSpace; rank: number } =>
        match.rank !== undefined
    )
    .sort((a, b) => a.rank - b.rank)
    .map((match) => match.space)
}

export type Point = [x: number, y: number]

/** Distance between neighbours in a row, and between rows (names fit below). */
export const PITCH = 108
export const ROW = PITCH * 1.12

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Honeycomb places, nearest the middle first. */
function honeycomb(count: number): Point[] {
  const reach = Math.ceil(Math.sqrt(count)) + 5
  const places: Point[] = []
  for (let row = -reach; row <= reach; row++)
    for (let column = -reach; column <= reach; column++)
      places.push([(column + (row & 1) / 2) * PITCH, row * ROW])
  return places.sort(
    (a, b) =>
      Math.hypot(...a) - Math.hypot(...b) ||
      Math.atan2(a[1], a[0]) - Math.atan2(b[1], b[0])
  )
}

/** One group: what is nested sits against what it is nested in. */
function clusterGroup(spaces: readonly CloudSpace[]): Map<string, Point> {
  const free = new Set(honeycomb(spaces.length))
  const placed = new Map<string, Point>()
  const children = new Map<string | undefined, CloudSpace[]>()
  const ids = new Set(spaces.map((space) => space.id))
  for (const space of spaces) {
    const anchor =
      space.anchorId && ids.has(space.anchorId) ? space.anchorId : undefined
    children.set(anchor, [...(children.get(anchor) ?? []), space])
  }
  const sizes = new Map<string, number>()
  const size = (space: CloudSpace): number => {
    const known = sizes.get(space.id)
    if (known !== undefined) return known
    const total = (children.get(space.id) ?? []).reduce(
      (sum, child) => sum + size(child),
      1
    )
    sizes.set(space.id, total)
    return total
  }
  const take = (near: Point | undefined, away?: Point): Point => {
    let best: Point = [0, 0]
    let bestCost = Infinity
    for (const place of free) {
      const middle = Math.hypot(...place)
      const cost =
        (near ? distance(place, near) : middle) -
        (away ? 0.12 * distance(place, away) : 0) +
        0.02 * middle
      if (cost < bestCost) {
        bestCost = cost
        best = place
      }
    }
    free.delete(best)
    return best
  }
  const placeChildren = (parent: CloudSpace, away?: Point) => {
    const at = placed.get(parent.id)
    if (!at) return
    const nested = [...(children.get(parent.id) ?? [])].sort(
      (a, b) => size(b) - size(a)
    )
    const branches = nested.filter((child) => size(child) > 1)
    for (const branch of branches) {
      // A branch with much inside needs room around it.
      const apart = nested.length > 1 || size(branch) > 4 ? 1.9 : 1
      placed.set(branch.id, take([at[0] + PITCH * apart, at[1]]))
    }
    const first = branches[0] && placed.get(branches[0].id)
    for (const leaf of nested.filter((child) => size(child) === 1))
      placed.set(leaf.id, take(at, first ?? away))
    for (const branch of branches) placeChildren(branch, at)
  }
  for (const top of children.get(undefined) ?? []) {
    placed.set(top.id, take(undefined))
    placeChildren(top)
  }
  return placed
}

export interface CloudLayout {
  places: Map<string, Point>
  /** Groups that carry a heading: all of them, when there is more than one. */
  headings: string[]
}

/** Each group is its own cloud; the first holds the middle and the others are
    packed around it, wider or taller to suit the space they open in. */
export function layoutCloud(
  groups: readonly CloudGroup[],
  aspect: number
): CloudLayout {
  const places = new Map<string, Point>()
  const taken: Point[] = []
  const gap = PITCH * 1.42
  const clear = (body: readonly Point[], dx: number, dy: number) =>
    body.every((point) =>
      taken.every((other) => {
        const x = point[0] + dx - other[0]
        const y = point[1] + dy - other[1]
        return x * x + y * y >= gap * gap
      })
    )
  for (const group of groups) {
    const cluster = clusterGroup(group.spaces)
    const points = [...cluster.values()]
    const middle: Point = taken.length
      ? [
          points.reduce((sum, point) => sum + point[0], 0) / points.length,
          points.reduce((sum, point) => sum + point[1], 0) / points.length,
        ]
      : [0, 0]
    const top = Math.min(...points.map((point) => point[1]))
    const topRow = points.filter((point) => point[1] < top + 30)
    // The heading above the top row needs room as well.
    const body: Point[] = [
      ...points,
      [
        topRow.reduce((sum, point) => sum + point[0], 0) / topRow.length,
        top - PITCH * 0.66,
      ],
    ]
    let shift: Point = [-middle[0], -middle[1]]
    if (taken.length) {
      let bestCost = Infinity
      const base = shift
      for (let angle = 0; angle < 360; angle += 12) {
        const x = Math.cos((angle * Math.PI) / 180)
        const y = Math.sin((angle * Math.PI) / 180)
        let reach = 60
        while (!clear(body, base[0] + x * reach, base[1] + y * reach))
          reach += 24
        const cost = ((x * reach) / aspect) ** 2 + (y * reach) ** 2
        if (cost < bestCost) {
          bestCost = cost
          shift = [base[0] + x * reach, base[1] + y * reach]
        }
      }
    }
    for (const point of body)
      taken.push([point[0] + shift[0], point[1] + shift[1]])
    for (const [id, point] of cluster)
      places.set(id, [point[0] + shift[0], point[1] + shift[1]])
  }
  return {
    places,
    headings: groups.length > 1 ? groups.map((group) => group.key) : [],
  }
}

/** Search results, best match in the middle. */
export function layoutMatches(
  matches: readonly CloudSpace[]
): Map<string, Point> {
  const spots = honeycomb(matches.length)
  return new Map(matches.map((space, index) => [space.id, spots[index]]))
}

/** The Space an arrow key moves to, or undefined at the edge. */
export function neighbourInDirection(
  places: ReadonlyMap<string, Point>,
  from: string,
  dx: number,
  dy: number
): string | undefined {
  const start = places.get(from)
  if (!start) return undefined
  let best: string | undefined
  let bestCost = Infinity
  for (const [id, point] of places) {
    if (id === from) continue
    const x = point[0] - start[0]
    const y = point[1] - start[1]
    const ahead = x * dx + y * dy
    const aside = Math.abs(x * dy - y * dx)
    if (ahead < 12 || aside > ahead * 2.2) continue
    const cost = ahead + aside * 1.6
    if (cost < bestCost) {
      bestCost = cost
      best = id
    }
  }
  return best
}

/** The lines shown for one Space: up through everything it is nested in, and
    down to what is directly inside it. */
export function nestingLines(
  spaces: readonly CloudSpace[],
  id: string | undefined
): [child: string, parent: string][] {
  if (!id) return []
  const byId = new Map(spaces.map((space) => [space.id, space]))
  const lines: [string, string][] = []
  let current = byId.get(id)
  while (current?.parentId && lines.length < spaces.length) {
    lines.push([current.id, current.parentId])
    current = byId.get(current.parentId)
  }
  for (const space of spaces)
    if (space.parentId === id) lines.push([space.id, id])
  return lines
}
