/**
 * Terminal commands the launcher can suggest, learned from what was run
 * before. Pure: shell.ts reads the shell's history and runs things.
 */
import type { ShellCommand } from "./model"
import { decayed, normalizeQuery } from "./rank"

export interface Ran {
  line: string
  /** Null when the shell keeps no times. */
  at: number | null
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** Fewer runs than this is not a habit. */
const HABIT = 3
const MAX_COMMANDS = 200
/** Commands run this close together belong to one errand. */
const TOGETHER_MS = 10 * MINUTE
/** Only the most used are compared with each other. */
const PAIRABLE = 40

/** They act on the folder a terminal was in, which history doesn't record. */
const NEEDS_FOLDER =
  "cd ls ll la l pwd pushd popd tree cat bat head tail less more open code cursor zed subl vi vim nvim nano emacs git g lazygit gh-dash npm npx pnpm pnpx yarn bun bunx deno node ts-node tsx python python3 pip pip3 uv uvx poetry pytest ruby bundle rails rake php composer go cargo rustc gcc clang make cmake just task gradle mvn swift xcodebuild pod fastlane terraform tofu tf pulumi docker-compose vite vitest jest eslint grep rg find fd sed awk sort wc diff jq claude codex opencode aider act direnv".split(
    " "
  )
/** Easy to regret, so running one always takes a terminal and typing it. */
const DESTRUCTIVE =
  "rm rmdir mv cp dd mkfs shred truncate chmod chown kill killall pkill shutdown reboot halt diskutil".split(
    " "
  )
/** Nothing is left of these once the shell that ran them is gone. */
const SHELL_ONLY =
  "exit clear reset history fc export unset set source . eval exec alias unalias echo printf read which type where man help env fg bg jobs wait touch mkdir ln true false test [ [[ for while if function sleep".split(
    " "
  )
const SKIPPED = new Set([...NEEDS_FOLDER, ...DESTRUCTIVE, ...SHELL_ONLY])
/** They ask for a password or draw a screen of their own. */
const NEEDS_TERMINAL = new Set(
  "sudo su ssh mosh sftp telnet top htop btop tmux screen watch k9s lazydocker psql mysql redis-cli mongosh passwd".split(
    " "
  )
)

const SECRETS = [
  /(pass(word|wd|phrase)?|secret|token|api[-_]?key|credentials?|bearer|authorization)["']?\s*[=:\s]\s*["']?[^\s"'-]/i,
  /:\/\/[^\s/@]+:[^\s/@]+@/,
  /\b(sk|pk|rk|ghp|gho|ghs|github_pat|glpat|xox[a-z]|AKIA|ASIA|AIza)[-_A-Za-z0-9]{12,}/,
  // A long run of mixed letters and digits is a key until proven otherwise.
  /(?=[A-Za-z0-9+_=]*\d)(?=[A-Za-z0-9+_=]*[A-Za-z])[A-Za-z0-9+_=]{28,}/,
]

const executableOf = (part: string): string =>
  part.split(/\s+/).find((text) => !/^\w+=/.test(text)) ?? ""

const programOf = (part: string): string => {
  const word = executableOf(part)
  return word.slice(word.lastIndexOf("/") + 1)
}

/** oh-my-zsh's git shortcuts (gst, gco, gaa) need a folder like git does. */
const isGitAlias = (program: string) =>
  /^g[a-z]{1,4}$/.test(program) && !["gh", "gpg", "gsed"].includes(program)

/**
 * One line of history as the commands in it, or none when it isn't something
 * to run again from anywhere: it needs a folder, could do damage, or looks
 * like it holds a secret.
 */
export function partsOf(line: string): string[] {
  const text = line.trim()
  if (text.length < 3 || text.length > 200 || !/^[\x20-\x7e]+$/.test(text))
    return []
  if (holdsSecret(text)) return []
  // Pipes, redirects and the rest can hide a second program, so only plain
  // commands and plain chains are read.
  if (/[;|<>`#\\\n]|\$\(|(^|[^&])&([^&]|$)/.test(text)) return []
  const parts = text.split(/\s*&&\s*/)
  if (parts.length > 1 && /["']/.test(text)) return []
  const usable = parts.every((part) => {
    const program = programOf(part)
    return (
      /^[\w][\w.+-]*$/.test(program) &&
      !SKIPPED.has(program) &&
      !isGitAlias(program) &&
      // bin/deploy is another file in another folder.
      !/^[^/~]+\//.test(executableOf(part)) &&
      !/(^|\s|=)\.{1,2}(\/|\s|$)/.test(part)
    )
  })
  return usable ? parts.map((part) => part.replace(/\s+/g, " ").trim()) : []
}

/** Longer than anyone types, and short enough to pass to a shell. */
const MAX_TYPED = 4000

/** What follows "!" in the search field, or null when it isn't a command. */
export function typedCommand(text: string): string | null {
  const typed = text.trimStart()
  return typed.startsWith("!") ? typed.slice(1).trim() : null
}

/** Whether a line can be handed to a terminal as it is. */
export const isRunnable = (line: unknown): line is string =>
  typeof line === "string" &&
  !!line.trim() &&
  line.length <= MAX_TYPED &&
  // oxlint-disable-next-line no-control-regex
  !/[\x00-\x08\x0b-\x1f\x7f]/.test(line)

export const holdsSecret = (line: string) =>
  SECRETS.some((secret) => secret.test(line))

export const needsTerminal = (part: string) =>
  NEEDS_TERMINAL.has(programOf(part))

/** It waits for a person to sign in, often on a page that reports back to it. */
export const isSignIn = (line: string) =>
  /\s(log-?in|sign-?in|auth refresh)(\s|$)/i.test(line)

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/**
 * The shell's history with the launcher's own runs. The launcher writes those
 * to zsh's history too, so the same run counts once, with the time it has.
 */
export function mergeRuns(history: readonly Ran[], own: readonly Ran[]): Ran[] {
  const second = ({ line, at }: Ran) => `${Math.floor(at! / 1000)} ${line}`
  const timed = new Set(history.filter(({ at }) => at !== null).map(second))
  const added = own.filter((run) => !timed.has(second(run)))
  const written = new Map<string, number>()
  for (const { line } of added) written.set(line, (written.get(line) ?? 0) + 1)
  const rest = history.filter(({ line, at }) => {
    const left = at === null ? (written.get(line) ?? 0) : 0
    if (left > 0) written.set(line, left - 1)
    return left === 0
  })
  return [...rest, ...added]
}

/** How long usually passes between runs, or null when there is no rhythm. */
export function rhythm(times: readonly number[]): number | null {
  // Trying the same thing twice in a row is one occasion.
  const occasions = times.filter(
    (at, i) => i === 0 || at - times[i - 1] > HOUR / 2
  )
  const recent = occasions.slice(-20)
  const gaps = recent.slice(1).map((at, i) => at - recent[i])
  if (gaps.length < 4) return null
  const usual = median(gaps)
  if (usual < HOUR || usual > 45 * DAY) return null
  const near = gaps.filter((gap) => gap >= usual / 2 && gap <= usual * 2)
  return near.length >= gaps.length * 0.6 ? usual : null
}

/** Around the time it is usually run again, and not yet given up on. */
export function isDue(command: ShellCommand, now: number): boolean {
  const { every, last } = command
  if (every === null || last === null) return false
  const passed = now - last
  return passed >= every * 0.85 && passed <= Math.max(every * 3, 4 * DAY)
}

interface Learned {
  line: string
  runs: number
  times: number[]
  score: number
}

function toCommand(
  { line, times, score }: Omit<Learned, "runs">,
  parts: string[],
  now: number
): ShellCommand {
  return {
    line,
    parts,
    used: { score, at: now },
    last: times.at(-1) ?? null,
    every: rhythm(times),
    terminal: parts.some(needsTerminal),
  }
}

/** The runs of `a` that had a run of `b` close by. */
function shared(a: Learned, b: Learned): number[] {
  let from = 0
  return a.times.filter((at) => {
    while (from < b.times.length && b.times[from] < at - TOGETHER_MS) from++
    return from < b.times.length && b.times[from] <= at + TOGETHER_MS
  })
}

const goTogether = (a: Learned, b: Learned): boolean => {
  const both = Math.min(shared(a, b).length, shared(b, a).length)
  return both >= HABIT && both >= 0.6 * Math.max(a.times.length, b.times.length)
}

/** Whether `a` is usually the one run first. */
const comesFirst = (a: Learned, b: Learned): boolean => {
  let before = 0
  for (const at of a.times)
    for (const other of b.times)
      if (Math.abs(other - at) <= TOGETHER_MS) before += other >= at ? 1 : -1
  return before === 0 ? a.line < b.line : before > 0
}

/** Commands usually run one after the other, as a single one. */
function combine(all: readonly Learned[], now: number): ShellCommand[] {
  const free = all
    .filter(({ line, times }) => times.length >= HABIT && !needsTerminal(line))
    .slice(0, PAIRABLE)
  const combined: ShellCommand[] = []
  while (free.length > 1) {
    const group = [free.shift()!]
    for (const other of [...free]) {
      if (group.length === 3) break
      if (!group.every((member) => goTogether(member, other))) continue
      group.push(other)
      free.splice(free.indexOf(other), 1)
    }
    if (group.length === 1) continue
    group.sort((a, b) => (comesFirst(a, b) ? -1 : 1))
    const parts = group.map(({ line }) => line)
    combined.push(
      toCommand(
        {
          line: parts.join(" && "),
          times: group.reduce(
            (times, member) =>
              times.filter((at) =>
                member.times.some((own) => Math.abs(own - at) <= TOGETHER_MS)
              ),
            group[0].times
          ),
          score: Math.min(...group.map(({ score }) => score)),
        },
        parts,
        now
      )
    )
  }
  return combined
}

/** What is worth suggesting, the most used first. */
export function learnCommands(ran: readonly Ran[], now: number) {
  const learned = new Map<string, Learned>()
  for (const { line, at } of ran)
    for (const [i, part] of partsOf(line).entries()) {
      const entry = learned.get(part) ?? {
        line: part,
        runs: 0,
        times: [],
        score: 0,
      }
      entry.runs++
      // Without a time it counts a little, however long ago it was.
      entry.score += at === null ? 0.25 : decayed({ score: 1, at }, now)
      // A moment apart, so a chain keeps the order it was typed in.
      if (at !== null && at <= now) entry.times.push(at + i)
      learned.set(part, entry)
    }
  const habits = [...learned.values()]
    .filter(({ runs }) => runs >= HABIT)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_COMMANDS)
  for (const habit of habits) habit.times.sort((a, b) => a - b)
  return [
    ...combine(habits, now),
    ...habits.map((habit) => toCommand(habit, [habit.line], now)),
  ]
}

/** How well `query` (normalized) names a command, on matchScore's scale. */
export function commandMatch(query: string, command: ShellCommand): number {
  if (query.length < 2) return 0
  const line = normalizeQuery(command.line)
  if (line === query) return 1000
  return Math.max(
    ...command.parts.map((part) => {
      const text = normalizeQuery(part)
      if (text === query) return 950
      if (text.startsWith(query)) return 900
      // "gcloud login" finds "gcloud auth application-default login".
      const words = text.split(/[^\p{L}\p{N}]+/u)
      let from = 0
      const inOrder = query.split(" ").every((typed) => {
        const at = words.findIndex(
          (word, i) => i >= from && word.startsWith(typed)
        )
        from = at + 1
        return at >= 0
      })
      return inOrder ? 720 : 0
    })
  )
}

/** "16 hours", "day", "3 days": how long a rhythm is, in words. */
export function rhythmText(every: number): string {
  const [size, unit] =
    every < 20 * HOUR
      ? [HOUR, "hour"]
      : every < 6 * DAY
        ? [DAY, "day"]
        : [7 * DAY, "week"]
  const count = Math.max(1, Math.round(every / (size as number)))
  return count === 1 ? `${unit}` : `${count} ${unit}s`
}
