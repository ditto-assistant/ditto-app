import { describe, expect, it } from "vitest"
import { AccessibleKnowledgeGraphSchema } from "@/api/accessibleKnowledgeGraphs"
import { ChatAgentSchema } from "@/api/chatAgents"
import { agentsOfSpace, chatSpaces } from "./launcherSpaces"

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
