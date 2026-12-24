// Course outline: turns a Space's files into modules, lessons and resources
// for the course home (DITTO-4054).
//
// Modules come from folders first ("/Module 1/Lesson 2.mp3" → module
// "Module 1"). Files at the Space root fall back to grouping by name pattern:
// "Premium CD 7 Track 3" → module "Premium CD 7", lesson 3;
// "Compliance Disc 8 - Questions" → module "Compliance", lesson 8
// "Questions". Sorting is numeric-aware throughout, so "Track 10" follows
// "Track 9".

export interface CourseFile {
  id: string
  agentId: string
  path: string
  title: string
  contentType: string
  fileType: string
  originalFilename?: string
  updatedAt?: string
}

export interface LessonProgressState {
  positionSeconds: number
  durationSeconds: number
  completed: boolean
  updatedAt: string
}

export interface CourseLesson {
  file: CourseFile
  moduleId: string
  /** 1-based position within the module after sorting. */
  index: number
  /** Number parsed from the name, when there was one. */
  number: number | null
  title: string
  durationSeconds: number
  progress: LessonProgressState | null
}

export interface CourseModule {
  id: string
  title: string
  lessons: CourseLesson[]
  completed: number
  durationSeconds: number
}

export interface CourseOutline {
  modules: CourseModule[]
  /** Every lesson in course order (module order, then lesson order). */
  lessons: CourseLesson[]
  resources: CourseFile[]
  completed: number
  total: number
  durationSeconds: number
}

const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
})

const AUDIO_EXT = /\.(mp3|m4a|wav|ogg|oga|flac|aac|opus|mpga)$/i
const RESOURCE_EXT = /\.(pdf|docx?|md|markdown|txt|rtf|pptx?|xlsx?|csv|html?)$/i

export function isCourseAudio(file: CourseFile): boolean {
  const type = `${file.contentType} ${file.fileType}`.toLowerCase()
  if (type.includes("video")) return false
  return (
    type.includes("audio") ||
    AUDIO_EXT.test(file.path) ||
    AUDIO_EXT.test(file.originalFilename ?? "")
  )
}

export function isCourseResource(file: CourseFile): boolean {
  if (isCourseAudio(file)) return false
  const type = `${file.contentType} ${file.fileType}`.toLowerCase()
  if (type.includes("image") || type.includes("video")) return false
  return (
    type.includes("pdf") ||
    type.includes("markdown") ||
    type.includes("document") ||
    type.includes("text") ||
    type.includes("docx") ||
    RESOURCE_EXT.test(file.path)
  )
}

function basename(path: string): string {
  const parts = path.split("/").filter(Boolean)
  return parts[parts.length - 1] ?? path
}

function stripExtension(name: string): string {
  return name.replace(/\.[a-z0-9]{1,5}$/i, "")
}

/** The file's display name: its title, else its filename without extension. */
export function courseFileName(file: CourseFile): string {
  const title = file.title.trim()
  if (title && title !== basename(file.path)) return stripExtension(title)
  return stripExtension(basename(file.path)).trim() || file.path
}

/** The folder a file sits in, joined with " / " ("" at the Space root). */
export function courseFolder(path: string): string {
  const parts = path.split("/").filter(Boolean)
  parts.pop()
  return parts.join(" / ")
}

const TOKEN =
  /\b(disc|disk|cd|track|lesson|part|chapter|episode|ep|session|module|unit|week|day)\.?\s*#?\s*(\d{1,4})\b/gi
const TRAILING_CONNECTOR = /[\s\-–—:_.,]*(?:\bto\b|\bthe\b)?[\s\-–—:_.,]*$/i

function cleanLabel(value: string): string {
  return value
    .replace(/^[\s\-–—:_.,]+/, "")
    .replace(TRAILING_CONNECTOR, "")
    .trim()
}

export interface ParsedLessonName {
  module: string | null
  number: number | null
  title: string
}

/**
 * Splits a root-level file name into module, lesson number and lesson title.
 * Returns module null when the name carries no recognizable series.
 */
export function parseLessonName(name: string): ParsedLessonName {
  const value = name.trim()
  const tokens = [...value.matchAll(TOKEN)]
  if (tokens.length >= 2) {
    // "Premium CD 7 Track 3": the module is everything up to the
    // second-to-last token, the lesson is the last token.
    const last = tokens[tokens.length - 1]!
    const lastStart = last.index ?? 0
    const module = cleanLabel(value.slice(0, lastStart))
    const rest = cleanLabel(value.slice(lastStart + last[0].length))
    return {
      module: module || null,
      number: Number(last[2]),
      title: rest || last[0].trim(),
    }
  }
  if (tokens.length === 1) {
    const only = tokens[0]!
    const start = only.index ?? 0
    const series = cleanLabel(value.slice(0, start))
    const rest = cleanLabel(value.slice(start + only[0].length))
    if (series) {
      return {
        module: series,
        number: Number(only[2]),
        title: rest || only[0].trim(),
      }
    }
  }
  // "Some Series 12": a trailing bare number.
  const trailing = /^(.*?\D)\s*(\d{1,4})$/.exec(value)
  if (trailing && cleanLabel(trailing[1]!)) {
    return {
      module: cleanLabel(trailing[1]!),
      number: Number(trailing[2]),
      title: value,
    }
  }
  return { module: null, number: null, title: value }
}

function moduleKey(title: string): string {
  return title.toLowerCase().replace(/\s+/g, " ").trim()
}

export const UNGROUPED_MODULE_TITLE = "More lessons"

/**
 * Folders with at least this many audio files are split into sub-modules when
 * their filenames form multiple recognizable series (e.g. "CD 1 Track 1..N",
 * "CD 2 Track 1..N"), keeping long multi-disc folders scannable and in order.
 */
const LARGE_FOLDER_SPLIT_THRESHOLD = 12

interface RawAudioEntry {
  file: CourseFile
  name: string
  folder: string
  parsed: ParsedLessonName
  durationSeconds: number
  progress: LessonProgressState | null
}

function splitLargeFolder(
  folder: string,
  entries: readonly RawAudioEntry[]
): Array<{
  id: string
  title: string
  items: Array<Omit<CourseLesson, "index">>
}> | null {
  if (entries.length < LARGE_FOLDER_SPLIT_THRESHOLD) return null
  const bySeries = new Map<string, { title: string; items: RawAudioEntry[] }>()
  const remainder: RawAudioEntry[] = []
  let matchedCount = 0

  for (const entry of entries) {
    if (entry.parsed.module) {
      const seriesKey = moduleKey(entry.parsed.module)
      const bucket = bySeries.get(seriesKey) ?? {
        title: entry.parsed.module,
        items: [],
      }
      bucket.items.push(entry)
      bySeries.set(seriesKey, bucket)
      matchedCount += 1
    } else {
      remainder.push(entry)
    }
  }

  if (bySeries.size < 2 || matchedCount * 2 < entries.length) return null

  const folderId = `folder:${moduleKey(folder)}`
  const out: Array<{
    id: string
    title: string
    items: Array<Omit<CourseLesson, "index">>
  }> = []

  for (const [seriesKey, bucket] of bySeries.entries()) {
    const id = `${folderId}::${seriesKey}`
    out.push({
      id,
      title: bucket.title,
      items: bucket.items.map((e) => ({
        file: e.file,
        moduleId: id,
        number: e.parsed.number,
        title: e.parsed.title || e.name,
        durationSeconds: e.durationSeconds,
        progress: e.progress,
      })),
    })
  }
  if (remainder.length > 0) {
    out.push({
      id: folderId,
      title: folder,
      items: remainder.map((e) => ({
        file: e.file,
        moduleId: folderId,
        number: e.parsed.number,
        title: e.name,
        durationSeconds: e.durationSeconds,
        progress: e.progress,
      })),
    })
  }
  return out
}

export function buildCourseOutline(
  files: readonly CourseFile[],
  options: {
    durations?: ReadonlyMap<string, number>
    progress?: ReadonlyMap<string, LessonProgressState>
  } = {}
): CourseOutline {
  const durations = options.durations ?? new Map()
  const progress = options.progress ?? new Map()
  const folderBuckets = new Map<
    string,
    { title: string; entries: RawAudioEntry[] }
  >()
  const groups = new Map<
    string,
    { title: string; items: Array<Omit<CourseLesson, "index">> }
  >()
  const resources: CourseFile[] = []

  for (const file of files) {
    if (!isCourseAudio(file)) {
      if (isCourseResource(file)) resources.push(file)
      continue
    }
    const name = courseFileName(file)
    const folder = courseFolder(file.path)
    const parsed = parseLessonName(name)
    const state = progress.get(file.id) ?? null
    const durationSeconds =
      durations.get(file.id) || (state?.durationSeconds ?? 0) || 0

    if (folder) {
      const fKey = moduleKey(folder)
      const bucket = folderBuckets.get(fKey) ?? { title: folder, entries: [] }
      bucket.entries.push({
        file,
        name,
        folder,
        parsed,
        durationSeconds,
        progress: state,
      })
      folderBuckets.set(fKey, bucket)
      continue
    }

    const moduleTitle = parsed.module ?? UNGROUPED_MODULE_TITLE
    const key = `name:${moduleKey(moduleTitle)}`
    const group = groups.get(key) ?? { title: moduleTitle, items: [] }
    group.items.push({
      file,
      moduleId: key,
      number: parsed.number,
      title: parsed.module ? parsed.title : name,
      durationSeconds,
      progress: state,
    })
    groups.set(key, group)
  }

  for (const [fKey, bucket] of folderBuckets.entries()) {
    const split = splitLargeFolder(bucket.title, bucket.entries)
    if (split) {
      for (const sub of split) {
        groups.set(sub.id, { title: sub.title, items: sub.items })
      }
      continue
    }
    const key = `folder:${fKey}`
    groups.set(key, {
      title: bucket.title,
      items: bucket.entries.map((e) => ({
        file: e.file,
        moduleId: key,
        number: e.parsed.number,
        title: e.name,
        durationSeconds: e.durationSeconds,
        progress: e.progress,
      })),
    })
  }

  const modules: CourseModule[] = [...groups.entries()]
    .map(([id, group]) => {
      const sorted = group.items.sort((a, b) => {
        if (a.number !== null && b.number !== null && a.number !== b.number) {
          return a.number - b.number
        }
        return collator.compare(a.title, b.title)
      })
      const lessons = sorted.map((lesson, i) => ({ ...lesson, index: i + 1 }))
      return {
        id,
        title: group.title,
        lessons,
        completed: lessons.filter((l) => l.progress?.completed).length,
        durationSeconds: lessons.reduce((sum, l) => sum + l.durationSeconds, 0),
      }
    })
    .sort((a, b) => {
      // The catch-all group always comes last.
      const aOther = a.title === UNGROUPED_MODULE_TITLE
      const bOther = b.title === UNGROUPED_MODULE_TITLE
      if (aOther !== bOther) return aOther ? 1 : -1
      return collator.compare(a.title, b.title)
    })

  const lessons = modules.flatMap((m) => m.lessons)
  resources.sort((a, b) =>
    collator.compare(courseFileName(a), courseFileName(b))
  )
  return {
    modules,
    lessons,
    resources,
    completed: lessons.filter((l) => l.progress?.completed).length,
    total: lessons.length,
    durationSeconds: lessons.reduce((sum, l) => sum + l.durationSeconds, 0),
  }
}

/**
 * The lesson to resume: the most recently played unfinished lesson, else the
 * first unfinished lesson in course order. Null when everything is complete.
 */
export function resumeLesson(outline: CourseOutline): {
  lesson: CourseLesson
  started: boolean
} | null {
  let latest: CourseLesson | null = null
  for (const lesson of outline.lessons) {
    const p = lesson.progress
    if (!p || p.completed || p.positionSeconds <= 0) continue
    const timestamp = Date.parse(p.updatedAt)
    const latestTimestamp = Date.parse(latest?.progress?.updatedAt ?? "")
    if (
      !latest ||
      (Number.isNaN(timestamp)
        ? p.updatedAt > (latest.progress?.updatedAt ?? "")
        : Number.isNaN(latestTimestamp) || timestamp > latestTimestamp)
    ) {
      latest = lesson
    }
  }
  if (latest) return { lesson: latest, started: true }
  const next = outline.lessons.find((l) => !l.progress?.completed)
  return next ? { lesson: next, started: false } : null
}

/** The lessons before and after `artifactId` in course order. */
export function adjacentLessons(
  outline: CourseOutline,
  artifactId: string
): { previous: CourseLesson | null; next: CourseLesson | null } {
  const i = outline.lessons.findIndex((l) => l.file.id === artifactId)
  if (i < 0) return { previous: null, next: null }
  return {
    previous: outline.lessons[i - 1] ?? null,
    next: outline.lessons[i + 1] ?? null,
  }
}

/** "1 h 5 min", "12 min", "45 s". */
export function formatLessonDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return ""
  const total = Math.round(seconds)
  if (total < 60) return `${total} s`
  const minutes = Math.round(total / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} h ${rest} min` : `${hours} h`
}
