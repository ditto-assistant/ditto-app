/**
 * This oracle owns how the persisted query cache survives a write and a
 * read: every Date in the cache comes back as a Date at the same instant, and
 * everything else comes back as JSON gives it. It owns
 * `serializePersistedCache` and `deserializePersistedCache` in
 * `src/lib/persistedCacheSerializer.ts`.
 *
 * ```ts
 * const raw = serializePersistedCache({ pairs: [{ at: new Date(0), id: "p1" }] })
 * deserializePersistedCache(raw) // → { pairs: [{ at: Date(1970-01-01T00:00:00.000Z), id: "p1" }] }
 * deserializePersistedCache('{"at":"1970-01-01T00:00:00.000Z"}') // → the string: a cache written before this format
 * ```
 *
 * Why would a cold boot throw? The cache is restored from IndexedDB without
 * passing its schema again, so a Date that comes back as a string breaks
 * every `.getTime()` on it (`persistedCacheSerializer.ts:1-7`, DITTO-3179,
 * DITTO-3228). A string that only looks like a date must not come back as a
 * Date either.
 *
 * Laws. For every cache value made of JSON values and valid Dates, nested in
 * objects and arrays under any keys, with subtrees shared at several paths
 * and objects that serialize through `toJSON`, reading what was written gives
 * what JSON gives, with every Date JSON wrote as its ISO string back as a
 * Date at the same instant (round trip). A cache written as plain JSON, before
 * this format, reads as JSON.parse reads it (plain JSON).
 *
 * How the oracle knows. The model is the platform's JSON with one change: a
 * replacer tags each value that is a Date before JSON turns it into a string.
 * The driver writes and reads with the module and tags every Date in what
 * comes back the same way, so the two are compared as plain data.
 *
 * Limits. A bare Date is never the root of a cache, and one at the root
 * comes back as its string. Invalid Dates, non-finite numbers, undefined,
 * functions, cycles and BigInts are not JSON values and are not generated.
 * Only what `serializePersistedCache` writes, or plain JSON, is read: what a
 * corrupted or hand-edited cache should read as (a missing header line, Date
 * paths that are not arrays or do not lead to an ISO string) is not decided,
 * so the read path's guards for it are open gaps. The size and speed of the
 * format are not checked.
 */
import fc from "fast-check"
import { differs, oracleProperty, pass } from "@tanstack/oracles"
import type { Observation, Verdict } from "@tanstack/oracles"
import {
  deserializePersistedCache,
  serializePersistedCache,
} from "./persistedCacheSerializer"

const DATE_TAG = "\u0000date"

// History grammar: a plain description of a cache value, so every history
// shrinks; `resolve` builds the value with real Dates, shared subtrees and
// toJSON objects.
type Node =
  | { k: "string"; s: string }
  | { k: "number"; n: number }
  | { k: "boolean"; b: boolean }
  | { k: "null" }
  | { k: "date"; ms: number }
  | { k: "isoString"; ms: number }
  | { k: "array"; items: Node[] }
  | { k: "object"; entries: Array<[string, Node]> }
  | { k: "shared"; inner: Node }
  | { k: "boxed"; inner: Node }
// Any value but a bare Date can be the root (see the limits).
type Root = Node

const MAX_MS = 8.64e15
const keyArb = fc.oneof(
  { arbitrary: fc.string({ maxLength: 10 }), weight: 4 },
  {
    arbitrary: fc.constantFrom("", "__proto__", "constructor", "toJSON", "0"),
    weight: 1,
  }
)
const msArb = fc.integer({ min: -MAX_MS, max: MAX_MS })
const { node: nodeArb } = fc.letrec<{ node: Node }>((tie) => ({
  node: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    fc.record({
      k: fc.constant("string" as const),
      s: fc.string({ maxLength: 8 }),
    }),
    fc.record({
      k: fc.constant("number" as const),
      n: fc.double({ noNaN: true, noDefaultInfinity: true }),
    }),
    fc.record({ k: fc.constant("boolean" as const), b: fc.boolean() }),
    fc.record({ k: fc.constant("null" as const) }),
    fc.record({ k: fc.constant("date" as const), ms: msArb }),
    fc.record({ k: fc.constant("isoString" as const), ms: msArb }),
    fc.record({
      k: fc.constant("array" as const),
      items: fc.array(tie("node"), { maxLength: 4 }),
    }),
    fc.record({
      k: fc.constant("object" as const),
      entries: fc.array(fc.tuple(keyArb, tie("node")), { maxLength: 4 }),
    }),
    fc.record({ k: fc.constant("shared" as const), inner: tie("node") }),
    fc.record({ k: fc.constant("boxed" as const), inner: tie("node") })
  ),
}))
const rootArb: fc.Arbitrary<Root> = nodeArb.filter((node) => node.k !== "date")

function build(node: Node): unknown {
  switch (node.k) {
    case "string":
      return node.s
    case "number":
      return node.n
    case "boolean":
      return node.b
    case "null":
      return null
    case "date":
      return new Date(node.ms)
    case "isoString":
      return new Date(node.ms).toISOString()
    case "array":
      return node.items.map(build)
    case "object": {
      // Own properties, so "__proto__" is a key like any other.
      const out: Record<string, unknown> = {}
      for (const [key, inner] of node.entries)
        Object.defineProperty(out, key, {
          value: build(inner),
          enumerable: true,
          writable: true,
          configurable: true,
        })
      return out
    }
    case "shared": {
      // The same subtree at two paths.
      const inner = build(node.inner)
      return { first: inner, second: [inner] }
    }
    case "boxed": {
      // An object JSON writes as what its toJSON returns.
      const inner = build(node.inner)
      return { toJSON: () => inner }
    }
  }
}
const resolve = (root: Root): unknown => build(root)

// The model: JSON, with each Date tagged before JSON writes it as a string.
function jsonWithDates(value: unknown): unknown {
  const text = JSON.stringify(
    value,
    function (this: Record<string, unknown>, key: string, out: unknown) {
      return this[key] instanceof Date ? { [DATE_TAG]: out } : out
    }
  )
  return text === undefined ? undefined : JSON.parse(text)
}

// What came back, with each Date tagged the same way.
function tagDates(value: unknown): unknown {
  if (value instanceof Date) return { [DATE_TAG]: value.toISOString() }
  if (Array.isArray(value)) return value.map(tagDates)
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value))
      Object.defineProperty(out, key, {
        value: tagDates((value as Record<string, unknown>)[key]),
        enumerable: true,
        writable: true,
        configurable: true,
      })
    return out
  }
  return value
}

const attempt = <T>(read: () => T): T | { thrown: string } => {
  try {
    return read()
  } catch (error) {
    return { thrown: String(error) }
  }
}

// Reach: the shapes the round trip depends on, read from the value.
const STATES = {
  nestedDate: "a Date two or more levels deep",
  dateInArray: "a Date inside an array",
  boxedDate: "a Date behind a toJSON",
  sharedDate: "a subtree with a Date at two paths",
  isoString: "a string that looks like a date",
  oddKey: "a Date under an unusual key",
  boxedRoot: "a root that serializes through toJSON",
} as const
const ODD_KEYS = new Set(["", "__proto__", "constructor", "toJSON", "0"])

function reached(value: unknown): string[] {
  const states = new Set<string>()
  if (
    value !== null &&
    typeof value === "object" &&
    typeof (value as { toJSON?: unknown }).toJSON === "function"
  )
    states.add(STATES.boxedRoot)
  const seen = new Map<object, number>()
  const walk = (
    node: unknown,
    depth: number,
    inArray: boolean,
    boxed: boolean,
    key: string | null
  ) => {
    if (node instanceof Date) {
      if (depth >= 2) states.add(STATES.nestedDate)
      if (inArray) states.add(STATES.dateInArray)
      if (boxed) states.add(STATES.boxedDate)
      if (key !== null && ODD_KEYS.has(key)) states.add(STATES.oddKey)
      return
    }
    if (typeof node === "string") {
      if (
        !Number.isNaN(Date.parse(node)) &&
        /^[+-]?\d{4,6}-\d\d-\d\dT/.test(node)
      )
        states.add(STATES.isoString)
      return
    }
    if (node === null || typeof node !== "object") return
    seen.set(node, (seen.get(node) ?? 0) + 1)
    const toJSON = (node as { toJSON?: unknown }).toJSON
    if (typeof toJSON === "function") {
      walk((toJSON as () => unknown).call(node), depth + 1, inArray, true, key)
      return
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1, true, boxed, null)
      return
    }
    for (const [k, v] of Object.entries(node))
      walk(v, depth + 1, inArray, boxed, k)
  }
  walk(value, 0, false, false, null)
  const hasDate = (node: unknown): boolean =>
    node instanceof Date ||
    (Array.isArray(node)
      ? node.some(hasDate)
      : node !== null &&
        typeof node === "object" &&
        Object.values(node).some(hasDate))
  for (const [node, count] of seen)
    if (count >= 2 && hasDate(node)) states.add(STATES.sharedDate)
  return [...states]
}

const ms = (iso: string) => Date.parse(iso)
const date = (iso: string): Node => ({ k: "date", ms: ms(iso) })
const constructed = {
  nested: {
    name: "dates nested in objects and arrays",
    enters: [STATES.nestedDate, STATES.dateInArray, STATES.isoString],
    build: (): Root => ({
      k: "object",
      entries: [
        [
          "pages",
          {
            k: "array",
            items: [
              {
                k: "object",
                entries: [
                  ["at", date("2026-12-12T08:00:00.000Z")],
                  [
                    "title",
                    { k: "isoString", ms: ms("2026-12-12T08:00:00.000Z") },
                  ],
                ],
              },
            ],
          },
        ],
      ],
    }),
  },
  boxed: {
    name: STATES.boxedDate,
    enters: [STATES.boxedDate],
    build: (): Root => ({
      k: "object",
      entries: [
        [
          "query",
          {
            k: "boxed",
            inner: {
              k: "object",
              entries: [["updatedAt", date("2026-01-01T00:00:00.000Z")]],
            },
          },
        ],
      ],
    }),
  },
  shared: {
    name: STATES.sharedDate,
    enters: [STATES.sharedDate],
    build: (): Root => ({
      k: "array",
      items: [
        {
          k: "shared",
          inner: {
            k: "object",
            entries: [["at", date("+010000-01-01T00:00:00.000Z")]],
          },
        },
      ],
    }),
  },
  boxedRoot: {
    name: STATES.boxedRoot,
    enters: [STATES.boxedRoot, STATES.boxedDate],
    build: (): Root => ({
      k: "boxed",
      inner: {
        k: "object",
        entries: [["client", date("2026-12-12T00:00:00.000Z")]],
      },
    }),
  },
  oddKeys: {
    name: STATES.oddKey,
    enters: [STATES.oddKey],
    build: (): Root => ({
      k: "object",
      entries: [
        ["", date("1969-12-31T23:59:59.999Z")],
        [
          "__proto__",
          {
            k: "object",
            entries: [["constructor", date("-000001-06-01T00:00:00.000Z")]],
          },
        ],
      ],
    }),
  },
}

function check(
  _value: unknown,
  trace: ReadonlyArray<Observation>,
  expected: unknown
): Verdict {
  // A read of null is an observation too, so test for the checkpoint.
  const read = trace.find((o) => o.checkpoint === "read")
  const seen = read ? read.value : "no observation"
  return differs("read", "round trip", seen, expected) ?? pass
}

oracleProperty({
  id: "persisted-cache.round-trip",
  law: {
    statement:
      "For every cache value made of JSON values and valid Dates, nested under any keys, with shared subtrees and toJSON objects, deserializePersistedCache(serializePersistedCache(value)) is what JSON gives for the value, with every Date JSON wrote as its ISO string back as a Date at the same instant.",
    authority:
      "src/lib/persistedCacheSerializer.ts:1-16 (a serializer for the persisted query cache that keeps Dates as Dates; restored data never passes its schema again, DITTO-3179, DITTO-3228; Date paths are recorded while serializing and only those are revived).",
    limits:
      "A bare Date is never the root: one at the root comes back as its string. Invalid Dates, non-finite numbers, undefined, functions, cycles and BigInts are not generated. A corrupted or hand-edited cache is not read.",
  },
  owns: [
    "src/lib/persistedCacheSerializer.ts#serializePersistedCache",
    "src/lib/persistedCacheSerializer.ts#deserializePersistedCache",
  ],
  histories: {
    arbitrary: rootArb,
    runs: 300,
    fixedSeeds: [20261212],
    states: [
      STATES.nestedDate,
      STATES.dateInArray,
      STATES.boxedDate,
      STATES.sharedDate,
      STATES.isoString,
      STATES.oddKey,
      STATES.boxedRoot,
    ],
    measured: [],
    constructed: [
      constructed.nested,
      constructed.boxed,
      constructed.shared,
      constructed.oddKeys,
      constructed.boxedRoot,
    ],
  },
  resolve,
  model: jsonWithDates,
  reached,
  driver: (value, observe) => {
    observe(
      "read",
      attempt(() =>
        tagDates(deserializePersistedCache(serializePersistedCache(value)))
      )
    )
  },
  check,
  calibrations: [
    {
      name: "a string that looks like a date comes back as a Date",
      law: "round trip",
      history: { constructed: constructed.nested.name },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "read"
            ? {
                ...o,
                value: {
                  pages: [
                    {
                      at: { [DATE_TAG]: "2026-12-12T08:00:00.000Z" },
                      title: { [DATE_TAG]: "2026-12-12T08:00:00.000Z" },
                    },
                  ],
                },
              }
            : o
        ),
    },
  ],
})

oracleProperty({
  id: "persisted-cache.plain-json",
  law: {
    statement:
      "For every cache value, a cache written as plain JSON before this format reads back as JSON.parse reads it: no Date is revived.",
    authority:
      "src/lib/persistedCacheSerializer.ts:14-15 (the format starts with DPC1 and a line of Date paths) and :56 (a value without that prefix is read as plain JSON).",
    limits: "The same domain as the round-trip law.",
  },
  owns: ["src/lib/persistedCacheSerializer.ts#deserializePersistedCache"],
  histories: {
    arbitrary: rootArb,
    runs: 200,
    fixedSeeds: [20261212],
    states: [STATES.nestedDate],
    measured: [
      STATES.dateInArray,
      STATES.boxedDate,
      STATES.sharedDate,
      STATES.isoString,
      STATES.oddKey,
      STATES.boxedRoot,
    ],
    constructed: [{ ...constructed.nested, enters: [STATES.nestedDate] }],
  },
  resolve,
  model: (value: unknown) => tagDates(JSON.parse(JSON.stringify(value))),
  reached,
  driver: (value, observe) => {
    observe(
      "read",
      attempt(() => tagDates(deserializePersistedCache(JSON.stringify(value))))
    )
  },
  check: (_value, trace, expected) => {
    // A read of null is an observation too, so test for the checkpoint.
    const read = trace.find((o) => o.checkpoint === "read")
    const seen = read ? read.value : "no observation"
    return differs("read", "plain JSON", seen, expected) ?? pass
  },
  calibrations: [
    {
      name: "an old cache gets its dates revived",
      law: "plain JSON",
      history: { constructed: constructed.nested.name },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "read"
            ? {
                ...o,
                value: {
                  pages: [
                    {
                      at: { [DATE_TAG]: "2026-12-12T08:00:00.000Z" },
                      title: "2026-12-12T08:00:00.000Z",
                    },
                  ],
                },
              }
            : o
        ),
    },
  ],
})
