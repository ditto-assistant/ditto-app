/**
 * Starting and continuing threads in T3 Code from the bar.
 *
 * T3 Code comes with its own command line tool, which hands a message to the
 * running app. So nothing is typed into its window, and it needs no permission.
 * The tool can't list projects, so those come from the app's own server on this
 * Mac, with a sign-in that can only read and ends by itself.
 */
import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { ListedChat } from "./chatList"
import type { LauncherApp } from "./model"
import type { OpenChatOutcome } from "./openChat"
import { parseT3Ref, type T3Ref } from "./openChatView"

const SIGN_IN_MINUTES = 10
/** T3 Code gets this long to start when it wasn't open. */
const START_MS = 45_000
const SEND_MS = 30_000
const MAX_PROJECTS = 40
const MAX_THREADS = 60
const PROTOCOL = { "x-t3-orchestration-protocol": "2" }

const NO_COMMAND = "No t3 command."
/** What T3 Code says when it turned a message down before taking it. */
const REFUSED =
  /^(No t3 command|No running T3 Code server|No T3 Code project matches)|was not found|is archived/

interface CommandResult {
  ok: boolean
  /** Stopped for taking too long, so what it did is unknown. */
  late: boolean
  stdout: string
  stderr: string
}

export interface T3Options {
  home: string
  run?: (args: string[], input?: string) => Promise<CommandResult>
  /** Opens the app, or a link in it. */
  open?: (app: LauncherApp, link?: string) => Promise<boolean>
  fetch?: typeof fetch
  wait?: (ms: number) => Promise<void>
  now?: () => number
}

type Json = Record<string, unknown>
const record = (value: unknown): Json =>
  value && typeof value === "object" ? (value as Json) : {}
const str = (value: unknown) => (typeof value === "string" ? value : "")
const list = (value: unknown) => (Array.isArray(value) ? value.map(record) : [])

/** The newest threads, and the projects with the one last used first. */
export function t3Chats(snapshot: unknown): ListedChat[] {
  const { projects, threads } = record(snapshot)
  const open = list(projects).filter((row) => !row.archivedAt && str(row.title))
  const titles = new Map(open.map((row) => [str(row.id), str(row.title)]))
  const used = new Map<string, number>()
  const recent = list(threads)
    .filter(isListed)
    .map((row) => ({
      row,
      at: Date.parse(str(row.latestUserMessageAt) || str(row.updatedAt)) || 0,
    }))
    .sort((a, b) => b.at - a.at)
  for (const { row, at } of recent) {
    const project = str(row.projectId)
    used.set(project, Math.max(used.get(project) ?? 0, at))
  }
  const last = (row: Json) =>
    used.get(str(row.id)) ?? (Date.parse(str(row.updatedAt)) || 0)
  const chat = (
    kind: "project" | "thread",
    row: Json,
    section: string
  ): ListedChat[] => {
    const ref = parseT3Ref(`${kind}:${str(row.id)}`)
    const name = str(row.title).trim().slice(0, 200)
    return ref && name
      ? [{ name, section, nth: 0, project: kind === "project", ref }]
      : []
  }
  return [
    ...open
      .sort((a, b) => last(b) - last(a))
      .slice(0, MAX_PROJECTS)
      .flatMap((row) => chat("project", row, "")),
    ...recent
      .filter(({ row }) => titles.has(str(row.projectId)))
      .slice(0, MAX_THREADS)
      .flatMap(({ row }) =>
        chat("thread", row, titles.get(str(row.projectId))!)
      ),
  ]
}

/** One of the person's own, and not a helper that another thread started. */
function isListed(thread: Json) {
  const { relationshipToParent, sideChat, workflowStep } = record(
    thread.lineage
  )
  return (
    !thread.archivedAt &&
    !thread.deletedAt &&
    relationshipToParent !== "subagent" &&
    sideChat !== true &&
    workflowStep !== true
  )
}

/** The model of the newest thread, for a project without one of its own. */
export function lastModel(snapshot: unknown, project: string): string[] | null {
  const threads = list(record(snapshot).threads)
    .filter(isListed)
    .sort((a, b) => (str(a.updatedAt) < str(b.updatedAt) ? 1 : -1))
  const thread =
    threads.find((row) => row.projectId === project) ?? threads.at(0)
  const { instanceId, model, options } = record(thread?.modelSelection)
  if (!str(instanceId) || !str(model)) return null
  return [
    `--provider=${str(instanceId)}`,
    `--model=${str(model)}`,
    ...list(options).map(({ id, value }) => `--option=${id}=${value}`),
  ]
}

const runTool =
  (home: string) =>
  (args: string[], input = ""): Promise<CommandResult> =>
    new Promise((resolve) => {
      const child = execFile(
        join(home, ".t3", "bin", "t3"),
        args,
        { timeout: SEND_MS, maxBuffer: 1024 * 1024, cwd: home },
        (error, stdout, stderr) =>
          resolve({
            ok: !error,
            late: error?.killed === true,
            stdout,
            stderr: error?.code === "ENOENT" ? NO_COMMAND : stderr,
          })
      )
      // It may be gone before it reads, which its exit already says.
      child.stdin?.on("error", () => {})
      child.stdin?.end(input)
    })

const openInMac = (app: LauncherApp, link?: string) =>
  new Promise<boolean>((resolve) => {
    execFile(
      "/usr/bin/open",
      ["-a", app.id, ...(link ? [link] : [])],
      { timeout: 15_000 },
      (error) => resolve(!error)
    )
  })

export class T3Code {
  private signIn: { token: string; until: number } | null = null
  private readonly run
  private readonly open
  private readonly fetch
  private readonly wait
  private readonly now

  constructor(private readonly options: T3Options) {
    this.run = options.run ?? runTool(options.home)
    this.open = options.open ?? openInMac
    this.fetch = options.fetch ?? fetch
    this.now = options.now ?? Date.now
    this.wait =
      options.wait ?? ((ms) => new Promise((done) => setTimeout(done, ms)))
  }

  /** The server of the running app, or null while there is none. */
  private async server() {
    try {
      const file = join(
        this.options.home,
        ".t3",
        "userdata",
        "server-runtime.json"
      )
      const origin = str(
        record(JSON.parse(await readFile(file, "utf8"))).origin
      )
      const answer = await this.fetch(
        new URL("/.well-known/t3/environment", origin),
        { signal: AbortSignal.timeout(3_000) }
      )
      const environment = str(record(await answer.json()).environmentId)
      return answer.ok && environment ? { origin, environment } : null
    } catch {
      return null
    }
  }

  private async token(): Promise<string> {
    if (this.signIn && this.signIn.until > this.now()) return this.signIn.token
    const { ok, stdout } = await this.run([
      ...["auth", "session", "issue", "--json"],
      ...["--scope", "orchestration:read"],
      ...["--ttl", `${SIGN_IN_MINUTES}m`, "--label", "Ditto launcher"],
    ])
    const token = ok ? str(record(JSON.parse(stdout)).token) : ""
    if (!token) throw new Error("No sign-in")
    // A minute less, so it can't end on the way.
    const until = this.now() + (SIGN_IN_MINUTES - 1) * 60_000
    this.signIn = { token, until }
    return token
  }

  private async snapshot(origin: string): Promise<unknown> {
    const answer = await this.fetch(
      new URL("/api/orchestration/shell", origin),
      {
        headers: { ...PROTOCOL, authorization: `Bearer ${await this.token()}` },
        signal: AbortSignal.timeout(10_000),
      }
    )
    if (answer.ok) return answer.json()
    // The next try signs in again: this one may have been taken back.
    this.signIn = null
    throw new Error("No list")
  }

  /** Its projects and threads, or null when it isn't running. */
  async chats(): Promise<ListedChat[] | null> {
    try {
      const server = await this.server()
      return server && t3Chats(await this.snapshot(server.origin))
    } catch {
      return null
    }
  }

  /** Starts a thread in a project, or continues one. Without text, opens it. */
  async send(
    app: LauncherApp,
    ref: T3Ref,
    text: string
  ): Promise<OpenChatOutcome> {
    const failed = (problem: string) => ({ sent: false as const, problem })
    let server = await this.server()
    if (!server) {
      if (!(await this.open(app)))
        return failed(`${app.name} could not be opened.`)
      const end = this.now() + START_MS
      while (!server && this.now() < end) {
        await this.wait(500)
        server = await this.server()
      }
      if (!server)
        return failed(`${app.name} didn’t start in time. Nothing was sent.`)
    }
    const at = ref.indexOf(":")
    const id = ref.slice(at + 1)
    const starts = ref.startsWith("project:")
    let thread = starts ? "" : id
    if (text) {
      // The message goes in on its own, so nothing in it is read as an option.
      const args = starts
        ? ["thread", "start", id, "-", "--json", "--generate-title"]
        : ["thread", "send", id, "-", "--json"]
      let result = await this.run(args, text)
      // T3 Code started nothing: no model is set as the default. Its own window
      // goes on with the last one then, so this does too.
      if (starts && !result.ok && /no default model/i.test(result.stderr)) {
        const model = await this.snapshot(server.origin).then(
          (snapshot) => lastModel(snapshot, id),
          () => null
        )
        if (!model)
          return failed(
            `Choose a default model in ${app.name}, then try again.`
          )
        result = await this.run([...args, ...model], text)
      }
      if (!result.ok)
        return failed(
          // T3 Code can fail after it took the message, and sent twice would be
          // worse than asking someone to look.
          !result.late && REFUSED.test(result.stderr)
            ? `${app.name} didn’t take that message. Nothing was sent.`
            : `It may be in ${app.name} already. Check there first.`
        )
      try {
        thread = str(record(JSON.parse(result.stdout)).threadId)
      } catch {
        thread = ""
      }
    }
    // It went. Showing it is only a courtesy.
    const link =
      thread &&
      `t3code://threads/${encodeURIComponent(server.environment)}/${encodeURIComponent(thread)}`
    const shown = await this.open(app, link || undefined)
    return shown || text
      ? { sent: true }
      : failed(`${app.name} could not be opened.`)
  }
}
