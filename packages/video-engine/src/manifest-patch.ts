/**
 * `video-engine manifest-patch`: an RFC 6902 JSON Patch on video.json,
 * validated before anything is written. A patch that fails to apply, or leaves
 * a manifest the build would reject, changes nothing and reports why.
 */
import { existsSync, readFileSync } from "node:fs"

import { UnsafeTargetError, writeFileAtomic } from "./atomic-write"
import { DRIVE, FLAG_KEY, flagsErrors } from "./flag-registry"

export type PatchOp =
  | { op: "add" | "replace" | "test"; path: string; value: unknown }
  | { op: "remove"; path: string }
  | { op: "move" | "copy"; from: string; path: string }

const OPS = new Set(["add", "remove", "replace", "move", "copy", "test"])
const MAX_OPS = 500

export class PatchError extends Error {}

/** RFC 6901: "" is the whole document; "/a/0/~1b" is a -> 0 -> "/b". */
export function parsePointer(pointer: string): string[] {
  if (pointer === "") return []
  if (!pointer.startsWith("/")) {
    throw new PatchError(`${JSON.stringify(pointer)} is not a JSON Pointer`)
  }
  const tokens = pointer
    .slice(1)
    .split("/")
    .map((t) => t.replace(/~1/g, "/").replace(/~0/g, "~"))
  // These name the object machinery, not manifest members: assigning
  // `__proto__` swaps the prototype, so inherited fields could pass
  // validation and then vanish from the written JSON.
  const bad = tokens.find((t) => FORBIDDEN_SEGMENTS.has(t))
  if (bad !== undefined) {
    throw new PatchError(
      `${JSON.stringify(pointer)}: the segment ${JSON.stringify(bad)} is not allowed`
    )
  }
  return tokens
}

const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"])

type Container = Record<string, unknown> | unknown[]

function isContainer(v: unknown): v is Container {
  return typeof v === "object" && v !== null
}

function isObject(v: unknown): v is Record<string, unknown> {
  return isContainer(v) && !Array.isArray(v)
}

function arrayIndex(arr: unknown[], token: string, forAdd: boolean): number {
  if (forAdd && token === "-") return arr.length
  if (!/^(0|[1-9][0-9]*)$/.test(token)) {
    throw new PatchError(`${JSON.stringify(token)} is not an array index`)
  }
  const i = Number(token)
  if (i > arr.length || (!forAdd && i === arr.length)) {
    throw new PatchError(`index ${i} is out of range`)
  }
  return i
}

function parentOf(doc: unknown, tokens: string[], path: string): Container {
  let cur: unknown = doc
  for (const t of tokens.slice(0, -1)) {
    if (Array.isArray(cur)) cur = cur[arrayIndex(cur, t, false)]
    else if (isObject(cur) && Object.hasOwn(cur, t)) cur = cur[t]
    else throw new PatchError(`${path}: no such location`)
  }
  if (!isContainer(cur))
    throw new PatchError(`${path}: parent is not a container`)
  return cur
}

function get(doc: unknown, path: string): unknown {
  let cur: unknown = doc
  for (const t of parsePointer(path)) {
    if (Array.isArray(cur)) cur = cur[arrayIndex(cur, t, false)]
    else if (isObject(cur) && Object.hasOwn(cur, t)) cur = cur[t]
    else throw new PatchError(`${path}: no such location`)
  }
  return cur
}

function add(doc: unknown, path: string, value: unknown): unknown {
  const tokens = parsePointer(path)
  if (!tokens.length) return value
  const parent = parentOf(doc, tokens, path)
  const last = tokens[tokens.length - 1]
  if (Array.isArray(parent))
    parent.splice(arrayIndex(parent, last, true), 0, value)
  // An own data property even for a name the prototype chain defines a
  // setter for; parsePointer already refuses the dangerous ones.
  else
    Object.defineProperty(parent, last, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    })
  return doc
}

function remove(doc: unknown, path: string): unknown {
  const tokens = parsePointer(path)
  if (!tokens.length) throw new PatchError("cannot remove the whole manifest")
  const parent = parentOf(doc, tokens, path)
  const last = tokens[tokens.length - 1]
  if (Array.isArray(parent)) parent.splice(arrayIndex(parent, last, false), 1)
  else if (Object.hasOwn(parent, last)) delete parent[last]
  else throw new PatchError(`${path}: no such location`)
  return doc
}

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((x, i) => equal(x, b[i]))
    )
  }
  if (!isObject(a) || !isObject(b)) return false
  const ka = Object.keys(a)
  const kb = Object.keys(b)
  return (
    ka.length === kb.length &&
    ka.every((k) => Object.hasOwn(b, k) && equal(a[k], b[k]))
  )
}

const clone = <T>(v: T): T => structuredClone(v)

/** Applies `ops` to a copy of `doc`; throws PatchError naming the failing op. */
export function applyPatch(doc: unknown, ops: unknown): unknown {
  if (!Array.isArray(ops) || ops.length === 0) {
    throw new PatchError("the patch must be a non-empty JSON array")
  }
  if (ops.length > MAX_OPS)
    throw new PatchError(`the patch has more than ${MAX_OPS} operations`)
  let out = clone(doc)
  ops.forEach((raw, i) => {
    const where = `operation ${i}`
    if (!isContainer(raw) || Array.isArray(raw) || !OPS.has(String(raw.op))) {
      throw new PatchError(`${where}: op must be one of ${[...OPS].join(", ")}`)
    }
    const op = raw as Record<string, unknown>
    if (typeof op.path !== "string")
      throw new PatchError(`${where}: path must be a string`)
    const needsValue =
      op.op === "add" || op.op === "replace" || op.op === "test"
    if (needsValue && !Object.hasOwn(op, "value")) {
      throw new PatchError(`${where}: ${op.op} needs a value`)
    }
    if ((op.op === "move" || op.op === "copy") && typeof op.from !== "string") {
      throw new PatchError(`${where}: ${op.op} needs from`)
    }
    try {
      switch (op.op) {
        case "add":
          out = add(out, op.path, clone(op.value))
          break
        case "remove":
          out = remove(out, op.path)
          break
        case "replace":
          get(out, op.path)
          out =
            op.path === ""
              ? clone(op.value)
              : add(remove(out, op.path), op.path, clone(op.value))
          break
        case "move": {
          const from = op.from as string
          if (op.path !== from && op.path.startsWith(`${from}/`)) {
            throw new PatchError("cannot move a value into itself")
          }
          const v = get(out, from)
          out = add(remove(out, from), op.path, v)
          break
        }
        case "copy":
          out = add(out, op.path, clone(get(out, op.from as string)))
          break
        case "test":
          if (!equal(get(out, op.path), op.value)) {
            throw new PatchError(`${op.path}: test failed`)
          }
          break
      }
    } catch (e) {
      if (e instanceof PatchError)
        throw new PatchError(`${where}: ${e.message}`)
      throw e
    }
  })
  return out
}

/** Names that become file names: scenes, lines and chrome variants. */
export const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

const MAX_VARIANTS = 32
const MAX_TABS = 16
const MAX_ICON = 20_000
/** Inline images only: an address would be fetched while the frame renders. */
const TAB_ICON =
  /^(ditto|discord|data:image\/(svg\+xml|png|jpeg|webp|gif)[;,][^]*)$/

/** `chrome`: the window frames render-chrome.ts draws (src/frame.html). */
export function chromeErrors(chrome: unknown): string[] {
  if (chrome === undefined || chrome === null) return []
  if (!isObject(chrome)) return ["/chrome must be an object of variants"]
  const errors: string[] = []
  const text = (v: unknown, at: string, max: number) => {
    if (v !== undefined && (typeof v !== "string" || v.length > max))
      errors.push(`${at} must be text of at most ${max} characters`)
  }
  const variants = Object.entries(chrome)
  if (variants.length > MAX_VARIANTS)
    errors.push(`/chrome has more than ${MAX_VARIANTS} variants`)
  for (const [name, v] of variants) {
    const at = `/chrome/${name}`
    if (!NAME.test(name))
      errors.push(`${at}: variant names are letters, digits, - and _`)
    if (!isObject(v)) {
      errors.push(`${at} must be an object`)
      continue
    }
    text(v.app, `${at}/app`, 200)
    text(v.url, `${at}/url`, 2000)
    const tabs = v.tabs ?? []
    if (!Array.isArray(tabs) || tabs.length > MAX_TABS || !tabs.every(isObject))
      errors.push(`${at}/tabs must be an array of at most ${MAX_TABS} tabs`)
    else
      tabs.forEach((tab, i) => {
        text(tab.title, `${at}/tabs/${i}/title`, 200)
        const { icon } = tab
        if (
          icon !== undefined &&
          (typeof icon !== "string" ||
            icon.length > MAX_ICON ||
            !TAB_ICON.test(icon))
        )
          errors.push(
            `${at}/tabs/${i}/icon must be ditto, discord or a data:image/ URL`
          )
      })
    if (v.profile === undefined) continue
    if (!isObject(v.profile)) {
      errors.push(`${at}/profile must be {name, color?}`)
      continue
    }
    text(v.profile.name, `${at}/profile/name`, 80)
    const { color } = v.profile
    if (
      color !== undefined &&
      (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color))
    )
      errors.push(`${at}/profile/color must be a #rrggbb color`)
  }
  return errors
}

/**
 * The manifest fields that name files the build reads: the logo intro/outro,
 * the music track or stems and the sfx kit. Each must stay inside the project
 * (or its work dir), so a patched manifest cannot point the build elsewhere.
 */
export function mediaPaths(
  o: Record<string, unknown>
): { at: string; value: unknown }[] {
  const out: { at: string; value: unknown }[] = []
  for (const k of ["intro", "outro"])
    if (o[k] !== undefined) out.push({ at: `/${k}`, value: o[k] })
  const music = o.music
  if (isContainer(music) && !Array.isArray(music)) {
    const mu = music as Record<string, unknown>
    if (mu.file !== undefined) out.push({ at: "/music/file", value: mu.file })
    const stems = mu.stems
    if (isContainer(stems) && !Array.isArray(stems))
      for (const [name, spec] of Object.entries(stems)) {
        const file =
          isContainer(spec) && !Array.isArray(spec)
            ? (spec as Record<string, unknown>).file
            : spec
        out.push({ at: `/music/stems/${name}`, value: file })
      }
  }
  const sfx = o.sfx
  if (isContainer(sfx) && !Array.isArray(sfx)) {
    const kit = (sfx as Record<string, unknown>).kit
    if (kit !== undefined) out.push({ at: "/sfx/kit", value: kit })
  }
  return out
}

/** `film --stills`: seconds, which also name the pictures. */
export const STILLS = /^\d+(\.\d+)?(,\d+(\.\d+)?)*$/

/**
 * `film`'s page and folders, when confined: paths that stay in the project.
 * Where they really lead is checked as the page loads them (film.ts). A patch
 * may leave a path that `before` already had, with the very same value.
 */
export function filmErrors(m: unknown, before?: unknown): string[] {
  const film = isObject(m) ? m.film : undefined
  const old = isObject(before) ? before.film : undefined
  if (film === undefined || equal(film, old)) return []
  const kept = (block: unknown, key: string, value: unknown) =>
    isObject(block) && Object.hasOwn(block, key) && equal(block[key], value)
  const oldMounts = isObject(old) ? old.mounts : undefined
  if (!isObject(film)) return ["/film must be an object"]
  const errors: string[] = []
  if (
    film.html !== undefined &&
    !relativeFile(film.html) &&
    !kept(old, "html", film.html)
  )
    errors.push("/film/html must be a relative path inside the project")
  const mounts = film.mounts ?? {}
  if (!isObject(mounts)) errors.push("/film/mounts must be an object")
  else
    for (const [name, folder] of Object.entries(mounts))
      if (!relativeFile(folder) && !kept(oldMounts, name, folder))
        errors.push(
          `/film/mounts/${name} must be a relative path inside the project`
        )
  return errors
}

export function relativeFile(v: unknown): boolean {
  return (
    typeof v === "string" &&
    v.length > 0 &&
    !v.startsWith("/") &&
    !DRIVE.test(v) &&
    !v.includes("\\") &&
    !v.split("/").includes("..")
  )
}

/**
 * The checks a manifest has to pass for the build to read it. Deliberately
 * structural: the stages own the meaning of every optional block.
 * `confined` (VIDEO_ENGINE_CONFINE=1, Ditto Desktop) requires media paths
 * relative to the project; skill users may keep absolute paths.
 */
/** `simRoute`: where the generated record.ts opens the simulator. */
export const SIM_ROUTE = /^\/(?!\/)[^\s\\]{0,2000}$/

export function validateManifest(
  m: unknown,
  { confined = true }: { confined?: boolean } = {}
): string[] {
  const errors: string[] = []
  if (!isContainer(m) || Array.isArray(m))
    return ["the manifest must be a JSON object"]
  const o = m as Record<string, unknown>
  if (typeof o.output !== "string" || !/^[^/\\:]+\.mp4$/.test(o.output)) {
    errors.push("/output must be a file name ending in .mp4")
  }
  for (const { at, value } of mediaPaths(o)) {
    if (confined) {
      if (!relativeFile(value))
        errors.push(`${at} must be a relative path inside the project`)
    } else if (typeof value !== "string" || !value) {
      errors.push(`${at} must be a file path`)
    }
  }
  const vo = o.vo
  if (vo !== undefined) {
    if (!isContainer(vo) || Array.isArray(vo))
      errors.push("/vo must be an object of lines")
    else
      for (const [k, v] of Object.entries(vo)) {
        if (!NAME.test(k))
          errors.push(`/vo/${k}: line keys are letters, digits, - and _`)
        if (typeof v !== "string" || !v.trim())
          errors.push(`/vo/${k} must be non-empty text`)
      }
  }
  if (
    o.captions !== undefined &&
    (!isContainer(o.captions) || Array.isArray(o.captions))
  ) {
    errors.push("/captions must be an object")
  }
  const voKeys =
    isContainer(vo) && !Array.isArray(vo)
      ? new Set(Object.keys(vo))
      : new Set<string>()
  const chrome = o.chrome
  errors.push(...chromeErrors(chrome))
  const variants =
    isContainer(chrome) && !Array.isArray(chrome)
      ? new Set(Object.keys(chrome))
      : null
  if (
    o.outroVo !== undefined &&
    (typeof o.outroVo !== "string" || !voKeys.has(o.outroVo))
  ) {
    errors.push("/outroVo must name a /vo line")
  }
  if (
    o.simRoute !== undefined &&
    (typeof o.simRoute !== "string" || !SIM_ROUTE.test(o.simRoute))
  ) {
    errors.push("/simRoute must be an app path starting with /, such as /?demo")
  }
  errors.push(...flagsErrors(o.flags))
  if (
    o.visibility !== undefined &&
    !VISIBILITIES.includes(o.visibility as string)
  ) {
    errors.push(`/visibility must be one of ${VISIBILITIES.join(", ")}`)
  }
  if (!Array.isArray(o.scenes)) {
    errors.push("/scenes must be an array")
    return errors
  }
  const seen = new Set<string>()
  o.scenes.forEach((s, i) => {
    const at = `/scenes/${i}`
    if (!isContainer(s) || Array.isArray(s)) {
      errors.push(`${at} must be an object`)
      return
    }
    const sc = s as Record<string, unknown>
    if (typeof sc.name !== "string" || !NAME.test(sc.name)) {
      errors.push(`${at}/name must be letters, digits, - and _`)
    } else if (seen.has(sc.name))
      errors.push(`${at}/name ${sc.name} is a duplicate`)
    else seen.add(sc.name)
    if (
      sc.vo !== undefined &&
      sc.vo !== null &&
      (typeof sc.vo !== "string" || !voKeys.has(sc.vo))
    ) {
      errors.push(`${at}/vo must name a /vo line`)
    }
    for (const k of ["voOffset"]) {
      if (
        sc[k] !== undefined &&
        (typeof sc[k] !== "number" || !Number.isFinite(sc[k]))
      ) {
        errors.push(`${at}/${k} must be a number`)
      }
    }
    // An app route the recorder opens before the scene starts recording, so
    // the page load stays off camera (a `url` step records the reload).
    if (
      sc.route !== undefined &&
      (typeof sc.route !== "string" || !SIM_ROUTE.test(sc.route))
    ) {
      errors.push(`${at}/route must be an app path starting with /`)
    }
    errors.push(...lowerThirdErrors(sc.lowerThird, `${at}/lowerThird`))
    const c = sc.chrome
    if (c === undefined) return
    const names =
      typeof c === "string"
        ? [c]
        : Array.isArray(c) &&
            c.length > 0 &&
            c.every(
              (r) =>
                isObject(r) &&
                typeof r.match === "string" &&
                typeof r.variant === "string"
            )
          ? c.map((r) => (r as { variant: string }).variant)
          : null
    if (!names)
      errors.push(`${at}/chrome must be a variant name or [{match, variant}]`)
    else
      for (const n of names)
        // build.py opens chrome-<variant>.png, whether or not /chrome names it.
        if (!NAME.test(n))
          errors.push(
            `${at}/chrome must name variants with letters, digits, - and _`
          )
        else if (variants && !variants.has(n))
          errors.push(`${at}/chrome ${n} is not in /chrome`)
  })
  return errors
}

/**
 * Where a cut may go: `private` (the default) and `library` stay in the
 * user's own account; `public` is gated on the feature-flag audit.
 */
export const VISIBILITIES = ["private", "library", "public"]

/** A scene's `lowerThird`: `{text?, flags?}`, burned in for the whole scene. */
export const LOWER_THIRD_MAX = 40

export function lowerThirdErrors(v: unknown, at: string): string[] {
  if (v === undefined) return []
  if (!isObject(v)) return [`${at} must be {text?, flags?}`]
  const errors: string[] = []
  if (
    v.text !== undefined &&
    (typeof v.text !== "string" ||
      !v.text.trim() ||
      v.text.length > LOWER_THIRD_MAX)
  )
    errors.push(`${at}/text must be 1 to ${LOWER_THIRD_MAX} characters`)
  if (v.flags !== undefined) {
    if (!Array.isArray(v.flags))
      errors.push(`${at}/flags must be an array of flag keys`)
    else
      v.flags.forEach((k, i) => {
        if (typeof k !== "string" || !FLAG_KEY.test(k))
          errors.push(`${at}/flags/${i} must be a flag key`)
      })
  }
  for (const k of Object.keys(v))
    if (k !== "text" && k !== "flags")
      errors.push(`${at}/${k} is not a lowerThird field`)
  return errors
}

export interface PatchResult {
  ok: boolean
  errors: string[]
}

/** Reads (or starts from {}), patches, validates and atomically writes the manifest. */
export function patchManifestFile(
  manifest: string,
  patchFile: string,
  {
    confine,
  }: {
    /** Extra checks on the patched manifest (the CLI's confinement). */
    confine?: (after: unknown, before: unknown) => string[]
  } = {}
): PatchResult {
  let ops: unknown
  try {
    ops = JSON.parse(readFileSync(patchFile, "utf8"))
  } catch {
    return { ok: false, errors: ["the patch file is not valid JSON"] }
  }
  // A new project has no manifest yet: the patch builds it from {}.
  let before: unknown = {}
  if (existsSync(manifest)) {
    let text: string
    try {
      text = readFileSync(manifest, "utf8")
    } catch {
      return { ok: false, errors: ["the manifest could not be read"] }
    }
    try {
      before = JSON.parse(text)
    } catch {
      return { ok: false, errors: ["the manifest is not valid JSON"] }
    }
  }
  let after: unknown
  try {
    after = applyPatch(before, ops)
  } catch (e) {
    if (e instanceof PatchError) return { ok: false, errors: [e.message] }
    throw e
  }
  // Unconfined (skill users), absolute media paths stay valid, as the build
  // accepts them; Ditto Desktop sets VIDEO_ENGINE_CONFINE=1.
  const errors = validateManifest(after, {
    confined: process.env.VIDEO_ENGINE_CONFINE === "1",
  })
  if (!errors.length && confine)
    for (const e of confine(after, before))
      if (!errors.includes(e)) errors.push(e)
  if (errors.length) return { ok: false, errors }
  try {
    writeFileAtomic(manifest, `${JSON.stringify(after, null, 2)}\n`)
  } catch (e) {
    if (e instanceof UnsafeTargetError)
      return { ok: false, errors: ["the manifest is not a regular file"] }
    throw e
  }
  return { ok: true, errors: [] }
}
