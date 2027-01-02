export interface Point {
  x: number
  y: number
}
export interface Bubble extends Point {
  r: number
}
export interface MapLink {
  a: string
  b: string
  count: number
}

/** The biggest group sits in the middle, the next four around it. */
const SLOTS = [
  [0.5, 0.465],
  [0.215, 0.15],
  [0.785, 0.12],
  [0.225, 0.82],
  [0.78, 0.8],
] as const

export const MAX_GROUPS = SLOTS.length

/** With no groups below it, the middle one sits lower, clear of the names above. */
const MIDDLE_ALONE_BELOW = 0.62

/** Room for a group's name under its bubble. */
export const NAME_HEIGHT = 28

/** Space kept between a name and another group's bubble. */
const NAME_GAP = 4

/**
 * Where each group's bubble goes. `counts` start with the biggest group. No two
 * bubbles overlap, and no name lies on another bubble: they shrink until every
 * name has its own room.
 */
export function placeGroups(
  counts: readonly number[],
  width: number,
  height: number
): Bubble[] {
  if (!counts.length || width <= 0 || height <= 0) return []
  if (counts.length === 1) {
    const r = Math.min(width * 0.4, height * 0.36)
    return [{ x: width / 2, y: (height - NAME_HEIGHT) / 2, r }]
  }
  let bubbles = placeAtScale(counts, width, height, 1)
  for (let scale = 0.98; scale > 0.5 && namesCollide(bubbles); scale -= 0.02)
    bubbles = placeAtScale(counts, width, height, scale)
  return bubbles
}

function placeAtScale(
  counts: readonly number[],
  width: number,
  height: number,
  scale: number
): Bubble[] {
  const middle = Math.min(width * 0.22, height * 0.215) * scale
  const around = Math.min(width * 0.2, height * 0.145) * scale
  const second = Math.max(1, counts[1])
  return counts.slice(0, MAX_GROUPS).map((count, index) => {
    const r =
      index === 0
        ? middle
        : around * (0.8 + 0.2 * Math.sqrt(Math.min(1, count / second)))
    const [x, slotY] = SLOTS[index]
    const y = index === 0 && counts.length <= 3 ? MIDDLE_ALONE_BELOW : slotY
    return {
      x: width * x,
      y: Math.min(height - NAME_HEIGHT - r, Math.max(r + 4, height * y)),
      r,
    }
  })
}

/** Whether a name, as wide as its bubble, touches another bubble or name. */
function namesCollide(bubbles: readonly Bubble[]): boolean {
  return bubbles.some((named) => {
    const top = named.y + named.r
    return bubbles.some((other) => {
      if (other === named) return false
      const x = clamp(other.x, named.x - named.r, named.x + named.r)
      const y = clamp(other.y, top, top + NAME_HEIGHT)
      return (
        Math.hypot(x - other.x, y - other.y) < other.r + NAME_GAP ||
        (Math.abs(named.x - other.x) < named.r + other.r &&
          Math.abs(top - other.y - other.r) < NAME_HEIGHT)
      )
    })
  })
}

/** A dot's radius: `largest` for the topic with the most memories. */
export function dotRadius(count: number, max: number, largest: number): number {
  return largest * (0.45 + 0.55 * Math.sqrt(Math.min(1, count / (max || 1))))
}

/**
 * The links worth drawing between `ids`: enough to hold every connected topic
 * together, strongest first, and a few more. Topics that share many memories
 * are all linked to each other, which drawn in full is a knot.
 */
export function visibleLinks<T extends MapLink>(
  ids: readonly string[],
  links: readonly T[]
): T[] {
  const parent = new Map(ids.map((id) => [id, id]))
  const root = (id: string): string => {
    let at = id
    while (parent.get(at) !== at) at = parent.get(at) as string
    return at
  }
  const sorted = links
    .filter((link) => parent.has(link.a) && parent.has(link.b))
    .sort((x, y) => y.count - x.count)
  const kept = new Set<T>()
  for (const link of sorted) {
    const a = root(link.a)
    const b = root(link.b)
    if (a === b) continue
    parent.set(a, b)
    kept.add(link)
  }
  let extra = Math.floor(ids.length / 3)
  for (const link of sorted) {
    if (extra === 0) break
    if (kept.has(link) || link.count < 2) continue
    kept.add(link)
    extra--
  }
  return sorted.filter((link) => kept.has(link))
}

interface MapBox {
  width: number
  height: number
  /** Space each dot keeps for itself and its label. */
  cell: { width: number; height: number }
  /** Keep the dots inside a circle instead of the whole box. */
  round?: boolean
}

const ROUNDS = 500
/** Space between a dot's centre and the top of its box. */
const DOT_TOP = 26

/**
 * Lays topics out so linked ones sit near each other and labels do not cover
 * each other. The same input always gives the same picture.
 */
export function layoutTopics(
  ids: readonly string[],
  links: readonly MapLink[],
  { width, height, cell, round }: MapBox
): Map<string, Point> {
  const total = ids.length
  if (!total || width <= 0 || height <= 0) return new Map()
  const middle = { x: width / 2, y: height / 2 }
  const at = new Map(
    ids.map((id, index) => {
      const angle = index * 2.4 + 0.6
      const reach = Math.sqrt(index / total) * 0.42
      return [
        id,
        {
          x: middle.x + Math.cos(angle) * reach * width,
          y: middle.y + Math.sin(angle) * reach * height,
        },
      ]
    })
  )
  const points = [...at.values()]
  const pairs = links.flatMap(({ a, b }) => {
    const from = at.get(a)
    const to = at.get(b)
    return from && to ? [[from, to] as const] : []
  })
  const ideal = Math.sqrt((width * height) / total) * 0.78

  for (let turn = 0; turn < ROUNDS; turn++) {
    for (const [p, q] of pairs) {
      const gap = Math.hypot(q.x - p.x, q.y - p.y) || 1
      push(p, q, (-(gap - ideal) / gap) * 0.06)
    }
    points.forEach((p, index) => {
      for (const q of points.slice(index + 1)) {
        const gap = Math.hypot(q.x - p.x, q.y - p.y) || 1
        push(p, q, (ideal / gap) ** 2 * 0.018 * (1.3 - turn / ROUNDS))
        separate(p, q, cell)
      }
      p.x += (middle.x - p.x) * 0.006
      p.y += (middle.y - p.y) * 0.006
    })
    for (const [p, q] of pairs)
      for (const other of points)
        if (other !== p && other !== q) clearLine(other, p, q, cell.height / 2)
    for (const p of points) {
      if (round) keepInCircle(p, middle, width / 2 - cell.width / 2)
      else {
        p.x = clamp(p.x, cell.width / 2, width - cell.width / 2)
        p.y = clamp(p.y, DOT_TOP, height - cell.height + DOT_TOP / 2)
      }
    }
  }
  return at
}

/** Moves two points apart by a share of the distance between them. */
function push(p: Point, q: Point, share: number) {
  const x = (q.x - p.x) * share
  const y = (q.y - p.y) * share
  p.x -= x
  p.y -= y
  q.x += x
  q.y += y
}

/** Slides two points apart the short way when their cells overlap. */
function separate(p: Point, q: Point, cell: MapBox["cell"]) {
  const x = q.x - p.x
  const y = q.y - p.y
  const overX = cell.width - Math.abs(x)
  const overY = cell.height - Math.abs(y)
  if (overX <= 0 || overY <= 0) return
  if (overX / cell.width < overY / cell.height) {
    const move = (overX / 2) * (x < 0 ? -1 : 1)
    p.x -= move
    q.x += move
  } else {
    const move = (overY / 2) * (y < 0 ? -1 : 1)
    p.y -= move
    q.y += move
  }
}

/** Nudges a point off a line it does not belong to. */
function clearLine(other: Point, p: Point, q: Point, room: number) {
  const x = q.x - p.x
  const y = q.y - p.y
  const along = clamp(
    ((other.x - p.x) * x + (other.y - p.y) * y) / (x * x + y * y || 1),
    0,
    1
  )
  const near = { x: p.x + x * along, y: p.y + y * along }
  const gap = Math.hypot(other.x - near.x, other.y - near.y) || 1
  if (gap >= room) return
  const share = ((room - gap) / gap) * 0.25
  other.x += (other.x - near.x) * share
  other.y += (other.y - near.y) * share
}

function keepInCircle(p: Point, middle: Point, reach: number) {
  const x = p.x - middle.x
  const y = p.y - middle.y
  const gap = Math.hypot(x, y)
  if (gap <= reach) return
  p.x = middle.x + (x / gap) * reach
  p.y = middle.y + (y / gap) * reach
}

function clamp(value: number, low: number, high: number) {
  return Math.max(low, Math.min(high, value))
}
