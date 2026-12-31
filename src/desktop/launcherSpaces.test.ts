import { describe, expect, it } from "vitest"
import { AccessibleKnowledgeGraphSchema } from "@/api/accessibleKnowledgeGraphs"
import { ChatAgentSchema } from "@/api/chatAgents"
import {
  agentsOfSpace,
  chatSpaces,
  inTime,
  launcherAccounts,
  launcherScopes,
  launcherSpaces,
  parseLauncherId,
  scopesOf,
} from "./launcherSpaces"

const graph = (alias: string, more = {}) =>
  AccessibleKnowledgeGraphSchema.parse({
    alias,
    kgID: `kg-${alias}`,
    mode: "shared",
    role: "editor",
    canWrite: true,
    ...more,
  })
const agent = (id: string, more = {}) =>
  ChatAgentSchema.parse({ id, name: id, ...more })

describe("the launcher's Spaces", () => {
  it("lists the ones that can be written to, by names that differ", () => {
    const org = { mode: "company", companyName: "Acme" }
    const spaces = chatSpaces([
      graph("me", { isMain: true, mode: "personal", role: "owner" }),
      graph("acme/main", { ...org, name: "Acme", isCompanyMain: true }),
      graph("acme/design", { ...org, name: "Design" }),
      graph("@a/notes", { name: "Notes" }),
      graph("@b/notes", { name: "Notes" }),
      graph("reader", { role: "viewer", canWrite: false }),
      graph("class", { role: "student", canChat: true, canWrite: false }),
    ])
    expect(spaces.map(({ label }) => label)).toEqual([
      "Personal Space",
      "Acme",
      "Acme / Design",
      "Notes (@a/notes)",
      "Notes (@b/notes)",
    ])
    expect(spaces[0]).toMatchObject({ kgID: "", alias: "main" })
  })

  it("lists only agents the person talks to", () => {
    const space = graph("acme")
    const listed = [
      agent("main:kg-acme", { kgId: "kg-acme" }),
      agent("helper"),
      agent("old", { status: "archived" }),
      agent("saves", { kind: "mcp" }),
      agent("router", { kind: "inference_endpoint" }),
    ]
    expect(
      agentsOfSpace(listed, space).map(({ id, kind }) => [id, kind])
    ).toEqual([
      ["main:kg-acme", "main"],
      ["helper", "chat"],
    ])
  })

  it("offers a Main nobody has written to, only where one can be made", () => {
    const kinds = (more: object) =>
      agentsOfSpace([], graph("acme", more)).map(({ kind }) => kind)
    expect(kinds({ mode: "company" })).toEqual(["main"])
    expect(kinds({ mode: "shared" })).toEqual([])
  })
})

describe("reading other Spaces", () => {
  it("gives up on a read that never answers", async () => {
    await expect(inTime(new Promise(() => {}), 5)).rejects.toThrow()
    await expect(inTime(Promise.resolve("read"), 5)).resolves.toBe("read")
  })
})

describe("the launcher's scopes", () => {
  const me = graph("main", { isMain: true, mode: "personal", role: "owner" })
  const org = { mode: "company", companyID: "c1", companyName: "Acme" }
  const acme = graph("acme/main", { ...org, name: "Acme", isCompanyMain: true })
  const design = graph("acme/design", { ...org, name: "Design" })
  const session = (uid: string, name: string, more = {}) => ({
    id: `slot-${uid}`,
    uid,
    email: `${uid}@example.com`,
    displayName: name,
    photoURL: null,
    lastActiveAt: 0,
    ...more,
  })
  const read = (graphs: (typeof me)[]) => ({ graphs, agents: new Map() })
  const list = (
    sessions: ReturnType<typeof session>[],
    graphs: Record<string, (typeof me)[]>
  ) =>
    launcherSpaces(
      launcherAccounts(sessions, "a"),
      new Map(Object.entries(graphs).map(([uid, own]) => [uid, read(own)]))
    )

  it("offers none when there is only one Space", () => {
    const spaces = list([session("a", "Maya")], { a: [me] })
    expect(launcherScopes(spaces, { uid: "a", kgID: "" })).toEqual([])
  })

  it("offers an organization once, with its own Space's agent", () => {
    const spaces = list([session("a", "Maya")], { a: [me, design, acme] })
    const scopes = launcherScopes(spaces, { uid: "a", kgID: "kg-acme/design" })
    expect(scopes.map(({ kind, name, open }) => [kind, name, open])).toEqual([
      ["org", "Acme", true],
      ["space", "Personal Space", false],
      ["space", "Acme / Design", true],
    ])
    expect(parseLauncherId(scopes[0].main)).toEqual({
      agentId: "main",
      kgID: "kg-acme/main",
      uid: "",
    })
  })

  it("reads a damaged id as nobody's", () => {
    for (const id of ["[oops", "[1,2]", "[]"])
      expect(parseLauncherId(id)).toEqual({ agentId: id, kgID: "", uid: "" })
  })

  it("tells accounts of the same name apart, the open one first", () => {
    expect(
      launcherAccounts(
        [
          session("b", "Maya"),
          session("a", "Maya", { profile: { name: "Maya", handle: "maya" } }),
          session("c", "Studio"),
        ],
        "a"
      ).map(({ name }) => name)
    ).toEqual(["@maya", "b@example.com", "Studio"])
  })

  it("lists a Space two accounts reach once, except in each account", () => {
    const spaces = list([session("a", "Maya"), session("b", "Studio")], {
      a: [me, acme],
      b: [me, acme, design],
    })
    expect(spaces.map((space) => [space.label, scopesOf(space)])).toEqual([
      ["Personal Space", ["account:a", "everywhere", "personal:a"]],
      ["Acme", ["account:a", "everywhere", "space:kg-acme/main", "org:c1"]],
      ["Personal Space (Studio)", ["account:b", "everywhere", "personal:b"]],
      ["Acme (Studio)", ["account:b"]],
      [
        "Acme / Design (Studio)",
        ["account:b", "everywhere", "space:kg-acme/design", "org:c1"],
      ],
    ])
    const scopes = launcherScopes(spaces, { uid: "a", kgID: "" })
    const studio = scopes.find(({ id }) => id === "account:b")!
    expect(studio).toMatchObject({ name: "Studio", open: false })
    expect(parseLauncherId(studio.main)).toMatchObject({ uid: "b", kgID: "" })
  })
})
