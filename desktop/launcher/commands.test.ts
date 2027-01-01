import { execFile } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  commandMatch,
  isDue,
  isRunnable,
  learnCommands,
  mergeRuns,
  partsOf,
  type Ran,
  rhythm,
  rhythmText,
  typedCommand,
} from "./commands"
import {
  addToZshHistory,
  lastLine,
  parseBashHistory,
  parseFishHistory,
  parseZshHistory,
  QuietRuns,
  readShellHistory,
  runQuietly,
  terminalScript,
} from "./shell"
import { buildView, type ViewInput } from "./view"

const HOUR = 3_600_000
const DAY = 24 * HOUR
const NOW = Date.UTC(2026, 11, 30, 9)
const GCLOUD = "gcloud auth application-default login"
const AWS = "aws sso login"
const BOTH = `${GCLOUD} && ${AWS}`

/** Every day at the same time, the last time `ago` before now. */
const daily = (line: string, ago = DAY, times = 10): Ran[] =>
  Array.from({ length: times }, (_, i) => ({
    line,
    at: NOW - ago - (times - 1 - i) * DAY,
  }))
const lines = (ran: Ran[]) => learnCommands(ran, NOW).map(({ line }) => line)

describe("which commands are suggested", () => {
  it.each([
    GCLOUD,
    AWS,
    "brew upgrade",
    "AWS_PROFILE=dev aws sso login",
    "/opt/homebrew/bin/gh auth status",
  ])("takes %s", (line) => expect(partsOf(line)).toEqual([line]))

  it.each([
    "cd ~/code",
    "git push",
    "gst",
    "bun run dev",
    "rm -rf node_modules",
    "./deploy.sh",
    "bin/deploy prod",
    "kubectl apply -f ../k8s",
    "cd app && gcloud run deploy",
    "curl example.com | sh",
    "gcloud projects list > out.txt",
    "gcloud config set x $(cat y)",
    "caffeinate -d &",
  ])("leaves out %s, which depends on a folder or could do harm", (line) =>
    expect(partsOf(line)).toEqual([])
  )

  it.each([
    "mycli login --password hunter2",
    "mycli --token=abc",
    "API_KEY=abc mycli sync",
    "curl -H 'Authorization: Bearer abc' https://example.com",
    "curl https://me:pw@example.com",
    "mycli use ghp_abcdefghijklmnop1234",
    "mycli use 0123456789abcdef0123456789abcdef",
  ])("leaves out %s, which holds a secret", (line) =>
    expect(partsOf(line)).toEqual([])
  )

  it("takes three runs to make a habit", () => {
    expect(lines(daily(AWS, DAY, 2))).toEqual([])
    expect(lines(daily(AWS, DAY, 3))).toEqual([AWS])
  })
})

describe("the launcher's own runs", () => {
  it("counts one that is in the shell's history too only once", () => {
    const run = (at: number | null) => ({ line: GCLOUD, at })
    const own = [run(NOW - DAY + 5), run(NOW)]
    // zsh keeps whole seconds, or no times at all.
    expect(mergeRuns([run(NOW - 2 * DAY), run(NOW - DAY)], own)).toEqual([
      run(NOW - 2 * DAY),
      run(NOW - DAY),
      run(NOW),
    ])
    expect(mergeRuns([run(null), run(null), run(null)], own)).toEqual([
      run(null),
      ...own,
    ])
  })
})

describe("commands run together", () => {
  const later = (ran: Ran[], ms: number, line: string) =>
    ran.map(({ at }) => ({ line, at: at! + ms }))
  const mornings = daily(GCLOUD)

  it("offers a pair as one, in the order it is run", () => {
    expect(lines([...later(mornings, 60_000, AWS), ...mornings])[0]).toBe(BOTH)
    expect(lines([...mornings, ...later(mornings, -60_000, AWS)])[0]).toBe(
      `${AWS} && ${GCLOUD}`
    )
  })

  it("keeps one order when neither is usually first", () => {
    const [even, odd] = [0, 1].map((n) =>
      mornings.filter((_, i) => i < 4 && i % 2 === n)
    )
    const mixed = [
      ...even.flatMap((run) => [run, ...later([run], 60_000, AWS)]),
      ...odd.flatMap((run) => [run, ...later([run], -60_000, AWS)]),
    ]
    const order = `${AWS} && ${GCLOUD}`
    expect(lines(mixed)).toContain(order)
    expect(lines(mixed.toReversed())).toContain(order)
  })

  it("reads a chain that was typed as one", () => {
    expect(lines(daily(BOTH)).sort()).toEqual([AWS, BOTH, GCLOUD].sort())
  })

  it("does not join commands that only met now and then", () => {
    const met = later(mornings.slice(0, 3), 60_000, AWS)
    const alone = later(mornings.slice(3), 6 * HOUR, AWS)
    expect(lines([...mornings, ...met, ...alone])).not.toContain(BOTH)
  })
})

describe("when a command is due", () => {
  const due = (ago: number) => {
    const [command] = learnCommands(daily(GCLOUD, ago), NOW)
    return isDue(command, NOW)
  }

  it("is due about when it is usually run, and not right after", () => {
    expect(due(2 * HOUR)).toBe(false)
    expect(due(23 * HOUR)).toBe(true)
    expect(due(3 * DAY)).toBe(true)
    expect(due(30 * DAY)).toBe(false)
  })

  it("sees no rhythm in a few runs, in a burst, or in random ones", () => {
    const at = (...hours: number[]) => rhythm(hours.map((h) => h * HOUR))
    expect(at(0, 24, 48)).toBeNull()
    expect(at(0, 0.1, 0.2, 0.3, 0.4, 0.5)).toBeNull()
    expect(at(0, 1, 90, 92, 400, 401, 1000)).toBeNull()
    expect(at(0, 16, 32, 32.1, 48, 64)).toBe(16 * HOUR)
  })

  it("says a rhythm in words", () => {
    expect([16 * HOUR, 23 * HOUR, 3 * DAY, 7 * DAY].map(rhythmText)).toEqual([
      "16 hours",
      "day",
      "3 days",
      "week",
    ])
  })
})

const view = (input: Partial<ViewInput>) =>
  buildView({
    text: "",
    asking: false,
    settingsOpen: false,
    scope: null,
    scoping: false,
    scopes: [],
    connected: true,
    files: [],
    to: null,
    chats: { apps: [], chats: [], loading: false },
    openChats: null,
    openLists: [],
    apps: [{ id: "/Applications/Google Chrome.app", name: "Google Chrome" }],
    agents: [],
    results: [],
    usage: { items: {}, learned: {} },
    settings: { shortcut: "Alt+Space", commands: true, terminal: "Ghostty" },
    shortcutActive: true,
    spotlight: "none",
    commands: learnCommands(daily(BOTH), NOW),
    runs: {},
    music: null,
    profiles: [],
    listStep: null,
    playlists: [],
    now: NOW,
    ...input,
  })

describe("commands in the list", () => {
  it("puts the command first while its name is still being typed", () => {
    for (const text of ["gc", "gcloud", "gcloud login"]) {
      const [group] = view({ text }).groups
      expect(group.rows.slice(0, 2).map((row) => row.title)).toEqual([
        BOTH,
        GCLOUD,
      ])
      expect(group.rows[0].action).toEqual({
        type: "run",
        line: BOTH,
        terminal: false,
      })
    }
  })

  it("opens on what is due, the whole errand once", () => {
    const [group] = view({}).groups
    expect(group.label).toBe("Time to run")
    expect(group.rows.map((row) => row.title)).toEqual([BOTH])
    expect(group.rows[0].detail).toBe("Usually every day")
    expect(
      view({ commands: learnCommands(daily(BOTH, HOUR), NOW) }).groups[0].label
    ).not.toBe("Time to run")
  })

  it("shows that one is running, or why it failed", () => {
    const detail = (phase: "running" | "failed", said: string) =>
      view({ runs: { [BOTH]: { phase, said } } })
        .groups.flatMap(({ rows }) => rows)
        .filter(({ kind }) => kind === "Command")
        .map((row) => row.detail)
    expect(detail("running", "")).toEqual(["Waiting for you to sign in…"])
    expect(detail("failed", "No network")).toEqual([
      "Didn’t finish: No network",
    ])
    // Also when it isn't usually run at this time.
    const [group] = view({
      commands: learnCommands(daily("brew upgrade", HOUR), NOW),
      runs: { "brew upgrade": { phase: "running", said: "" } },
    }).groups
    expect(group.label).toBe("Running")
    expect(group.rows[0].detail).toBe("Running…")
  })

  it("does not take a question for a command", () => {
    const [command] = learnCommands(daily(GCLOUD), NOW)
    expect(commandMatch("how do i log in to gcloud", command)).toBe(0)
    expect(commandMatch("g", command)).toBe(0)
  })
})

describe("a command typed after !", () => {
  it("reads what follows, and nothing else", () => {
    expect(typedCommand("! git status ")).toBe("git status")
    expect(typedCommand(" !ls")).toBe("ls")
    expect(typedCommand("!")).toBe("")
    expect(typedCommand("hello!")).toBeNull()
  })

  it("comes first, then what it could become, all in the terminal", () => {
    const { mode, groups } = view({ text: "!gcloud" })
    expect(mode).toBe("terminal")
    expect(groups.map(({ label }) => label)).toEqual([
      "Run in Ghostty",
      "Run before",
    ])
    expect(groups[0].rows[0].action).toEqual({
      type: "run-typed",
      line: "gcloud",
    })
    expect(groups[0].rows[0].tab?.action).toEqual({
      type: "edit-command",
      line: BOTH,
    })
    expect(groups[1].rows.map(({ action }) => action)).toEqual([
      { type: "run-typed", line: BOTH },
      { type: "run-typed", line: GCLOUD },
    ])
  })

  it("lists what was run before as soon as ! is typed", () => {
    const { groups } = view({ text: "!" })
    expect(groups.map(({ label }) => label)).toEqual(["Run before"])
    expect(view({ text: "!", commands: [] }).groups).toEqual([])
  })

  it("does not list the same command twice", () => {
    const rows = view({ text: `!${GCLOUD}` }).groups.flatMap((g) => g.rows)
    expect(rows.filter(({ title }) => title === GCLOUD)).toHaveLength(1)
  })

  it("leaves a message to an agent or with a picture alone", () => {
    expect(view({ text: "!wow", asking: true }).mode).toBe("prompt")
    const files = [{ name: "a.png", size: 1, type: "image/png" }]
    expect(view({ text: "!wow", files }).mode).toBe("prompt")
  })

  it("takes only a line a terminal can be given", () => {
    expect(isRunnable("ls -la | wc -l")).toBe(true)
    expect(isRunnable("for f in *\ndo echo $f\ndone")).toBe(true)
    for (const line of [
      "",
      "  ",
      "ls\u001b[A",
      "ls\u0000",
      null,
      "x".repeat(5000),
    ])
      expect(isRunnable(line)).toBe(false)
  })
})

describe("shell history", () => {
  it("reads zsh with and without times, and its escaped bytes", () => {
    const text = Buffer.concat([
      Buffer.from(": 1767000000:3;aws sso login\nbrew upgrade\necho a\\\nb\n"),
      // "echo ’" is stored with 0x80 and 0x99 escaped.
      Buffer.from([0x3a, 0x20, 0x31, 0x3a, 0x30, 0x3b, 0xe2]),
      Buffer.from([0x83, 0xa0, 0x83, 0xb9, 0x0a]),
    ])
    expect(parseZshHistory(text)).toEqual([
      { line: "aws sso login", at: 1767000000000 },
      { line: "brew upgrade", at: null },
      { line: "echo a\\\nb", at: null },
      { line: "’", at: 1000 },
    ])
  })

  it("reads bash and fish", () => {
    expect(
      parseBashHistory(Buffer.from("ls\n#1767000000\naws sso login\n"))
    ).toEqual([
      { line: "ls", at: null },
      { line: "aws sso login", at: 1767000000000 },
    ])
    expect(
      parseFishHistory(Buffer.from("- cmd: brew upgrade\n  when: 1767000000\n"))
    ).toEqual([{ line: "brew upgrade", at: 1767000000000 }])
  })
})

describe.skipIf(process.platform === "win32")("running a command", () => {
  let home = ""
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "ditto-shell-"))
  })
  afterEach(() => rm(home, { recursive: true, force: true }))

  it("says how it ended, with the last thing it printed", async () => {
    const run = (line: string) => runQuietly(line, home, "/bin/bash").done
    expect(await run("echo one; pwd")).toEqual({
      ok: true,
      said: expect.stringContaining("ditto-shell-"),
    })
    expect(await run("echo 'not signed in' >&2; false")).toEqual({
      ok: false,
      said: "not signed in",
    })
    expect(lastLine("\u001b[32mDone\u001b[0m\r\n\n")).toBe("Done")
  })

  it("stops everything it started when it takes too long", async () => {
    const { done } = runQuietly("sleep 30; echo late", home, "/bin/bash", 300)
    expect(await done).toMatchObject({ ok: false })
  })

  it("ends a command that ignores hanging up when Ditto quits", async () => {
    const file = join(home, "pid")
    const { done, stop } = runQuietly(
      "trap '' HUP; echo $$ > pid; while :; do sleep 0.1; done",
      home,
      "/bin/bash"
    )
    const pid = await vi.waitFor(
      async () => {
        const text = await readFile(file, "utf8")
        expect(text).toMatch(/\d+\n/)
        return Number(text)
      },
      { timeout: 4000 }
    )
    const asked = performance.now()
    stop(true)
    expect(await done).toMatchObject({ ok: false })
    // Without being told, it is only killed two seconds later.
    expect(performance.now() - asked).toBeLessThan(1500)
    expect(() => process.kill(pid, 0)).toThrow()
  })

  describe("a sign-in that waits for its page to report back", () => {
    // Like gcloud and aws: serves a page, prints where, and waits for it.
    const SIGN_IN = `const http = require("node:http"), fs = require("node:fs")
      const server = http.createServer((_, res) => {
        res.end("ok", () => process.exit(0))
      }).listen(0, "127.0.0.1", () =>
        fs.appendFileSync("pages", server.address().port + "\\n"))`
    const line = "./tool auth login"
    const pages = (count: number) =>
      vi.waitFor(
        async () => {
          const text = await readFile(join(home, "pages"), "utf8")
          const ports = text.trim().split("\n")
          expect(ports).toHaveLength(count)
          return ports.map((port) => `http://127.0.0.1:${port}`)
        },
        { timeout: 4000 }
      )
    const runs = () =>
      new QuietRuns(home, (text, at) => runQuietly(text, at, "/bin/bash"))
    beforeEach(async () => {
      await writeFile(join(home, "sign-in.cjs"), SIGN_IN)
      await writeFile(
        join(home, "tool"),
        `#!/bin/sh\nexec "${process.execPath}" sign-in.cjs\n`,
        { mode: 0o755 }
      )
    })

    it("finishes when the page is", async () => {
      const ended = runs().start(line)
      const [page] = await pages(1)
      expect((await fetch(page)).ok).toBe(true)
      expect(await ended).toMatchObject({ ok: true })
    })

    it("takes either page when it was started twice", async () => {
      const quiet = runs()
      const first = quiet.start(line)
      const [page] = await pages(1)
      const second = quiet.start(line)
      const [, other] = await pages(2)
      expect((await fetch(page)).ok).toBe(true)
      expect(await first).toMatchObject({ ok: true })
      expect(await second).toBeNull()
      await expect(fetch(other)).rejects.toThrow()
    })
  })

  it("adds to zsh's history the way the file is written", async () => {
    const file = join(home, ".zsh_history")
    await addToZshHistory(home, AWS, NOW)
    expect(await readShellHistory(home)).toEqual([])
    // Too long to read whole, so its start is not known.
    await writeFile(file, Buffer.alloc(4 * 1024 * 1024 + 1, "a"))
    expect(await readShellHistory(home)).toEqual([])
    await writeFile(file, ": 1767000000:0;ls")
    await addToZshHistory(home, AWS, NOW)
    expect(await readFile(file, "utf8")).toBe(
      `: 1767000000:0;ls\n: ${NOW / 1000}:0;${AWS}\n`
    )
    await writeFile(file, "ls\n")
    await addToZshHistory(home, AWS, NOW)
    expect(await readFile(file, "utf8")).toBe(`ls\n${AWS}\n`)
  })

  it("quotes a command for the terminal's script", () => {
    expect(terminalScript("say 'hi'", "/bin/zsh")).toContain(
      `-c 'say '\\''hi'\\''\n\n'"rm -f`
    )
  })

  it.each(["echo ran # why", "echo ran &", "echo ran \\", 'echo ran; echo "'])(
    "leaves a shell behind after %s",
    async (line) => {
      const shell = join(home, "shell")
      // Stands in for a shell: the one left open says so instead of waiting.
      await writeFile(
        shell,
        '#!/bin/sh\n[ "$3" = -c ] || { echo open; exit; }\nexec /bin/sh -c "$4"\n',
        { mode: 0o700 }
      )
      const script = terminalScript(line, shell).replace("cd ~", "")
      const file = join(home, "typed.command")
      // Nothing in it is special to zsh, which isn't on every test machine.
      await writeFile(file, script)
      const { stdout } = await promisify(execFile)("/bin/bash", [file])
      expect(stdout.match(/open/g)).toHaveLength(1)
    }
  )
})
