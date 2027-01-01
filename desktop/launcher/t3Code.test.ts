import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  openChatGroup,
  openChatProblem,
  parseOpenChats,
  parseT3Ref,
} from "./openChatView"
import { lastModel, t3Chats, T3Code } from "./t3Code"

const app = {
  id: "/Applications/T3 Code (Nightly).app",
  name: "T3 Code (Nightly)",
}
const thread = (id: string, projectId: string, day: number, more = {}) => ({
  id: `mcp:${id}`,
  projectId,
  title: id,
  updatedAt: `2026-12-${day}T00:00:00.000Z`,
  latestUserMessageAt: null,
  archivedAt: null,
  lineage: { relationshipToParent: null },
  modelSelection: { instanceId: "codex", model: `model-${id}` },
  ...more,
})
const project = (id: string, more = {}) => ({
  id,
  title: `Project ${id}`,
  archivedAt: null,
  updatedAt: "2026-12-01T00:00:00.000Z",
  ...more,
})
const shell = {
  projects: [
    project("a"),
    project("b"),
    project("old", { archivedAt: "2026-12-02T00:00:00.000Z" }),
  ],
  threads: [
    thread("first", "a", 10),
    thread("second", "b", 20, {
      modelSelection: {
        instanceId: "claude",
        model: "opus",
        options: [{ id: "effort", value: "high" }],
      },
    }),
    thread("helper", "b", 30, {
      lineage: { relationshipToParent: "subagent" },
    }),
    thread("gone", "a", 30, { archivedAt: "2026-12-30T00:00:00.000Z" }),
  ],
}

describe("T3 Code's projects and threads", () => {
  it("lists the last used first, without helpers and archived ones", () => {
    expect(
      t3Chats(shell).map(({ name, section, ref }) => [name, section, ref])
    ).toEqual([
      ["Project b", "", "project:b"],
      ["Project a", "", "project:a"],
      ["second", "Project b", "thread:mcp:second"],
      ["first", "Project a", "thread:mcp:first"],
    ])
    expect(t3Chats(null)).toEqual([])
  })

  it("takes no id that the tool could read as an option", () => {
    expect(parseT3Ref("project:--force")).toBeUndefined()
    expect(parseT3Ref("other:a")).toBeUndefined()
    expect(parseT3Ref("thread:mcp:a-1")).toBe("thread:mcp:a-1")
  })

  it("keeps the ids in a saved list", () => {
    const saved = { appId: app.id, open: "", chats: t3Chats(shell) }
    expect(parseOpenChats(JSON.parse(JSON.stringify(saved)))).toEqual(saved)
  })

  it("offers a new thread first, and the open one first for a picture", () => {
    const listed = { appId: app.id, open: "", chats: t3Chats(shell) }
    const labels = (files: { type: string }[]) =>
      openChatGroup(app, "hi", files, listed).map(({ label }) => label)
    expect(labels([])).toEqual(["Start a thread in", "Threads", "Send to"])
    expect(labels([{ type: "image/png" }])[0]).toBe("Send to")
    const [first] = openChatGroup(app, "hi", [], listed)[0].rows
    expect(first.action).toEqual({
      type: "send-open-chat",
      app,
      target: "chat:0:project:b",
    })
  })

  it("says what can't go there", () => {
    const picture = [{ type: "image/png" }]
    const to = (target: Parameters<typeof openChatProblem>[1], text: string) =>
      openChatProblem(app, target, text, [])
    expect(to("chat:0:project:b", "")).toMatch(/^Type a message/)
    expect(to("chat:0:thread:mcp:a", "")).toBe("")
    expect(openChatProblem(app, "chat:0:project:b", "hi", picture)).toMatch(
      /^Pictures/
    )
    expect(openChatProblem(app, "current", "hi", picture)).toBe("")
  })

  it("goes on with the project's last model, or else the last one", () => {
    expect(lastModel(shell, "a")).toEqual([
      "--provider=codex",
      "--model=model-first",
    ])
    expect(lastModel(shell, "new")).toEqual([
      "--provider=claude",
      "--model=opus",
      "--option=effort=high",
    ])
    expect(lastModel({ threads: [] }, "a")).toBeNull()
  })
})

describe("sending to T3 Code", () => {
  let home: string
  let ran: { args: string[]; input?: string }[]
  let opened: (string | undefined)[]
  let answers: { ok?: boolean; late?: boolean; out?: unknown; err?: string }[]

  const start = () =>
    writeFile(
      join(home, ".t3/userdata/server-runtime.json"),
      JSON.stringify({ origin: "http://127.0.0.1:3773" })
    )
  const make = (onOpen: () => Promise<unknown> = async () => {}) => {
    let time = 0
    return new T3Code({
      home,
      now: () => time,
      wait: async (ms) => void (time += ms),
      open: async (_app, link) => {
        opened.push(link)
        await onOpen()
        return true
      },
      run: async (args, input) => {
        if (args[0] === "auth")
          return {
            ok: true,
            late: false,
            stdout: '{"token":"secret"}',
            stderr: "",
          }
        ran.push({ args, input })
        const { ok = true, late = false, out, err = "" } = answers.shift() ?? {}
        return { ok, late, stdout: JSON.stringify(out ?? {}), stderr: err }
      },
      fetch: (async (url: URL, init?: RequestInit) => {
        if (url.pathname === "/.well-known/t3/environment")
          return Response.json({ environmentId: "env" })
        const { authorization } = (init?.headers ?? {}) as Record<
          string,
          string
        >
        return authorization === "Bearer secret"
          ? Response.json(shell)
          : new Response("", { status: 401 })
      }) as typeof fetch,
    })
  }

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "t3-"))
    await mkdir(join(home, ".t3/userdata"), { recursive: true })
    ran = []
    opened = []
    answers = []
  })
  afterEach(() => rm(home, { recursive: true }))

  it("starts a thread with the message on its own, then shows it", async () => {
    await start()
    answers = [{ out: { threadId: "mcp:new" } }]
    expect(await make().send(app, "project:a", "--force it")).toEqual({
      sent: true,
    })
    expect(ran).toEqual([
      {
        args: ["thread", "start", "a", "-", "--json", "--generate-title"],
        input: "--force it",
      },
    ])
    expect(opened).toEqual(["t3code://threads/env/mcp%3Anew"])
  })

  it("names the last model when the project has none", async () => {
    await start()
    const err = "Pass modelSelection: the project has no default model."
    answers = [{ ok: false, err }, { out: { threadId: "mcp:new" } }]
    expect((await make().send(app, "project:b", "hi")).sent).toBe(true)
    expect(ran[1].args).toContain("--model=opus")
  })

  it("continues a thread, and only opens it without a message", async () => {
    await start()
    answers = [{ out: { threadId: "mcp:first" } }]
    const t3 = make()
    await t3.send(app, "thread:mcp:first", "more")
    await t3.send(app, "thread:mcp:first", "")
    expect(ran).toEqual([
      { args: ["thread", "send", "mcp:first", "-", "--json"], input: "more" },
    ])
    expect(opened).toEqual(Array(2).fill("t3code://threads/env/mcp%3Afirst"))
  })

  it("never tries again once it may have gone", async () => {
    await start()
    for (const answer of [
      { ok: false, late: true },
      { ok: false, err: "Could not reach the T3 Code server at x." },
      { ok: false, err: "Could not load the thread after sending." },
      { ok: false },
    ]) {
      answers = [answer]
      ran = []
      const outcome = await make().send(app, "thread:mcp:first", "hi")
      expect(outcome).toMatchObject({
        sent: false,
        problem: expect.stringMatching(/already/),
      })
      expect(ran).toHaveLength(1)
    }
    for (const err of [
      "Thread mcp:first was not found.",
      "Thread mcp:first is archived and cannot receive messages.",
      "No T3 Code project matches 'a'.",
    ]) {
      answers = [{ ok: false, err }]
      expect(await make().send(app, "thread:mcp:first", "hi")).toMatchObject({
        problem: expect.stringMatching(/Nothing was sent/),
      })
    }
  })

  it("opens the app first when it isn't running, and says if it won't start", async () => {
    answers = [{ out: { threadId: "mcp:new" } }]
    expect(await make().chats()).toBeNull()
    expect((await make(start).send(app, "project:a", "hi")).sent).toBe(true)
    await rm(join(home, ".t3/userdata/server-runtime.json"))
    ran = []
    expect(await make().send(app, "project:a", "hi")).toMatchObject({
      problem: expect.stringMatching(/didn’t start/),
    })
    expect(ran).toEqual([])
  })
})
