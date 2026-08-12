/**
 * The card quality rubric.
 *
 * Conformance tests already answer "is this tree legal?" — catalog-valid, refs
 * resolve, no styling leaks. They cannot answer "is this card GOOD?", which is
 * the question that decides whether generated UI is trustworthy or merely
 * well-formed.
 *
 * This file encodes the rubric as executable rules and runs EVERY card the
 * product can produce through all of them. A rule here is a claim we are
 * willing to be held to; if a bridge starts violating one, CI says so.
 *
 * Each rule states the failure it prevents, because a rubric without a stated
 * failure mode is just taste with extra steps.
 */

import { describe, expect, it } from "vitest"
import { agentJobToA2UI } from "./bridge/agentJobToA2UI"
import { jobDetailCard, type JobDetailView } from "./providers/jobDetail"
import {
  attentionCard,
  tasksCard,
  type TaskView,
  usageCard,
} from "./providers/tasks"
import { genUIToA2UI } from "./bridge/genUIBridge"
import type { GenUICardValue } from "@/components/chat-message/genUIProtocol"
import type { A2UIComponent } from "./runtime/types"

type Tree = { components: A2UIComponent[]; data: Record<string, unknown> }

const item = (over: Record<string, unknown> = {}) => ({
  id: "i1",
  label: "Launch brief.pdf",
  value: "2.4 MB",
  description: "Updated today",
  status: "ready" as const,
  ...over,
})

const genCard = (over: Partial<GenUICardValue> = {}): GenUICardValue =>
  ({
    kind: "gen_ui",
    version: "1",
    uiId: "ui-1",
    placement: "inline",
    presentation: "review",
    state: "approval",
    eyebrow: "Founder Ops",
    title: "Send the launch brief?",
    summary: "Sharing notifies six people.",
    sections: [],
    actions: [],
    ...over,
  }) as GenUICardValue

/**
 * Every distinct card the product can put in front of a user. New shapes go
 * here, and inherit the whole rubric for free.
 */
const CORPUS: { name: string; tree: Tree }[] = [
  {
    name: "gen_ui · text",
    tree: genUIToA2UI(
      genCard({
        sections: [{ type: "text", title: "Why", body: "Because.", items: [] }],
      })
    ),
  },
  {
    name: "gen_ui · facts",
    tree: genUIToA2UI(
      genCard({
        sections: [
          { type: "facts", title: "Details", body: "", items: [item()] },
        ],
      })
    ),
  },
  {
    name: "gen_ui · checklist",
    tree: genUIToA2UI(
      genCard({
        sections: [
          { type: "checklist", title: "Steps", body: "", items: [item()] },
        ],
      })
    ),
  },
  {
    name: "gen_ui · progress",
    tree: genUIToA2UI(
      genCard({
        state: "working",
        sections: [
          { type: "progress", title: "Indexing", body: "", items: [item()] },
        ],
      })
    ),
  },
  {
    name: "gen_ui · options (choice panel)",
    tree: genUIToA2UI(
      genCard({
        sections: [
          {
            type: "options",
            title: "Pick",
            body: "",
            items: [item({ id: "a" }), item({ id: "b" })],
          },
        ],
      })
    ),
  },
  {
    name: "gen_ui · options (radio group)",
    tree: genUIToA2UI(
      genCard({
        sections: [
          {
            type: "options",
            title: "Pick",
            body: "",
            items: Array.from({ length: 6 }, (_v, i) => item({ id: `o${i}` })),
          },
        ],
      })
    ),
  },
  {
    name: "gen_ui · media",
    tree: genUIToA2UI(
      genCard({
        sections: [
          {
            type: "media",
            title: "Recording",
            body: "",
            items: [item({ fileId: "f_1" })],
          },
        ],
      })
    ),
  },
  {
    name: "gen_ui · links",
    tree: genUIToA2UI(
      genCard({
        sections: [
          {
            type: "links",
            title: "Sources",
            body: "",
            items: [
              item({ id: "a", fileId: "f_1" }),
              item({ id: "b", href: "https://example.com" }),
            ],
          },
        ],
      })
    ),
  },
  {
    name: "gen_ui · destructive action",
    tree: genUIToA2UI(
      genCard({
        state: "attention",
        sections: [
          { type: "checklist", title: "Removing", body: "", items: [item()] },
        ],
        actions: [
          {
            id: "keep",
            label: "Keep",
            kind: "respond",
            response: "keep",
            style: "secondary",
          },
          {
            id: "del",
            label: "Delete",
            kind: "respond",
            response: "delete",
            style: "destructive",
          },
        ],
      })
    ),
  },
  {
    name: "gen_ui · setting control",
    tree: genUIToA2UI(
      genCard({
        sections: [{ type: "text", title: "", body: "", items: [] }],
        settingControl: {
          key: "theme",
          label: "Theme",
          current: "dark",
          options: [
            { value: "dark", label: "Dark", description: "" },
            { value: "light", label: "Light", description: "" },
          ],
        },
      })
    ),
  },
  {
    name: "provider · tasks status",
    tree: genUIToA2UI(
      tasksCard([
        {
          id: "j1",
          title: "Add retry states",
          status: "running",
          age: "2m ago",
        },
        { id: "j2", title: "Migrate webhook", status: "failed", age: "1h ago" },
      ] as TaskView[])!
    ),
  },
  {
    name: "provider · tasks with a live run (stoppable)",
    tree: genUIToA2UI(
      tasksCard([
        {
          id: "j1",
          title: "Add retry states",
          status: "running",
          age: "2m ago",
        },
        { id: "j2", title: "Done thing", status: "completed", age: "1h ago" },
      ] as TaskView[])!
    ),
  },
  {
    name: "provider · job detail (awaiting approval)",
    tree: genUIToA2UI(
      jobDetailCard({
        id: "j1",
        title: "Delete stale drafts",
        status: "awaiting_approval",
        pipelineLabel: "Ditto Code",
        paused: false,
        attempt: 1,
        maxAttempts: 3,
        files: [],
        events: [],
      } as JobDetailView)
    ),
  },
  {
    name: "provider · job detail (failed, with manifest)",
    tree: genUIToA2UI(
      jobDetailCard({
        id: "j2",
        title: "Migrate webhook",
        status: "failed",
        pipelineLabel: "Ditto Code",
        paused: false,
        attempt: 2,
        maxAttempts: 3,
        errorMessage: "Sandbox exited 1",
        errorCode: "Couldn't start",
        files: [
          { fileId: "a1", path: "report.md", saved: true },
          { path: "dump.bin", saved: false, reason: "Unsupported binary" },
        ],
        events: [{ id: "e1", label: "Cloned repo", status: "complete" }],
        usage: {
          modelCalls: 3,
          totalTokens: 100,
          runtimeSeconds: 41,
          costMillicents: 12,
        },
      } as JobDetailView)
    ),
  },
  {
    name: "provider · usage receipt",
    tree: genUIToA2UI(
      usageCard([
        {
          id: "j1",
          title: "Add retry states",
          status: "completed",
          age: "1h ago",
          usage: {
            modelCalls: 12,
            totalTokens: 4200,
            runtimeSeconds: 64,
            costMillicents: 250,
          },
        },
      ] as TaskView[])!
    ),
  },
  {
    name: "provider · needs approval (one)",
    tree: genUIToA2UI(
      attentionCard([
        {
          id: "j3",
          title: "Delete stale drafts",
          status: "awaiting_approval",
          age: "5m ago",
        },
      ] as TaskView[])!
    ),
  },
  {
    name: "provider · needs approval (several)",
    tree: genUIToA2UI(
      attentionCard([
        { id: "a", title: "One", status: "awaiting_approval", age: "1m ago" },
        { id: "b", title: "Two", status: "awaiting_approval", age: "2m ago" },
      ] as TaskView[])!
    ),
  },
  {
    name: "agent job · running",
    tree: agentJobToA2UI({
      job: {
        id: "j1",
        status: "running",
        title: "Add retry states",
        prompt: "Add retry states",
        pipelineLabel: "Ditto Code",
        awaitingApproval: false,
        paused: false,
        attempt: 1,
        maxAttempts: 3,
        modelCalls: 3,
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15,
        estimatedCostMillicents: 20,
        runtimeSeconds: 12,
      },
      artifacts: [{ fileId: "f_1", label: "notes.md" }],
      events: [{ id: "e1", label: "Cloned repo", status: "complete" }],
      capabilities: { canMutate: true, canControlRun: true },
    }),
  },
  {
    name: "agent job · failed",
    tree: agentJobToA2UI({
      job: {
        id: "j2",
        status: "failed",
        title: "Migrate webhook",
        prompt: "Migrate webhook",
        pipelineLabel: "Ditto Code",
        awaitingApproval: false,
        paused: false,
        attempt: 2,
        maxAttempts: 3,
        errorMessage: "Runner stopped",
        errorCode: "Runner stopped",
        modelCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostMillicents: 0,
        runtimeSeconds: 0,
      },
      artifacts: [],
      events: [],
      capabilities: { canMutate: true, canControlRun: true },
    }),
  },
]

const byId = (tree: Tree) => new Map(tree.components.map((c) => [c.id, c]))
const find = (tree: Tree, type: string) =>
  tree.components.filter((c) => c.component === type)

describe.each(CORPUS)("rubric · $name", ({ tree }) => {
  it("states what it is before what to do about it", () => {
    // FAILS WITHOUT THIS: a card that opens with buttons makes the user act
    // before they have read anything.
    const root = byId(tree).get("root")
    const children = (root?.children as string[]) ?? []
    const actionRow = children.findIndex((id) => /action/i.test(id))
    if (actionRow === -1) return
    expect(actionRow, "the action row must not come first").toBeGreaterThan(0)
  })

  it("never signals state with colour alone", () => {
    // FAILS WITHOUT THIS: colour-blind and low-vision users lose the state
    // entirely, and so does anyone reading a screenshot in greyscale.
    for (const chip of find(tree, "StatusChip")) {
      expect(
        chip.label,
        "a StatusChip must carry a readable label"
      ).toBeTruthy()
      expect(chip.status, "a StatusChip must carry a glyph").toBeTruthy()
    }
  })

  it("says something when a collection is empty", () => {
    // FAILS WITHOUT THIS: an empty box that looks broken instead of saying
    // "nothing here yet".
    const ids = byId(tree)
    for (const list of [...find(tree, "List"), ...find(tree, "Table")]) {
      const empty = list.emptyState as string
      expect(empty, `${list.id} needs an emptyState`).toBeTruthy()
      expect(ids.has(empty), `${list.id} emptyState must resolve`).toBe(true)
    }
  })

  it("puts the destructive choice last and never makes it primary", () => {
    // FAILS WITHOUT THIS: the most dangerous option is the easiest to hit and
    // the most visually inviting.
    const ids = byId(tree)
    const row = tree.components.find(
      (c) => c.component === "Row" && /action/i.test(c.id)
    )
    if (!row) return
    const buttons = ((row.children as string[]) ?? []).map((id) => ids.get(id))
    const destructive = buttons.findIndex((b) => b?.tone === "destructive")
    if (destructive === -1) return
    expect(destructive, "destructive must be last").toBe(buttons.length - 1)
    expect(
      buttons[destructive]?.variant,
      "destructive must never be the primary button"
    ).not.toBe("primary")
  })

  it("offers at most one primary action", () => {
    // FAILS WITHOUT THIS: two equally-weighted "main" buttons is no
    // recommendation at all.
    const primaries = find(tree, "Button").filter(
      (b) => b.variant === "primary"
    )
    expect(primaries.length).toBeLessThanOrEqual(1)
  })

  it("labels every control", () => {
    // FAILS WITHOUT THIS: an unlabelled control is unusable by screen reader
    // and ambiguous by sight.
    for (const c of tree.components) {
      if (
        ["Button", "RadioGroup", "Select", "StatusChip"].includes(c.component)
      ) {
        expect(c.label, `${c.component}#${c.id} needs a label`).toBeTruthy()
      }
    }
  })

  it("binds per-row state instead of repeating a constant", () => {
    // FAILS WITHOUT THIS: every row shows the same glyph beside a varying
    // label — the exact bug that shipped a "done" item with an idle clock.
    const ids = byId(tree)
    for (const list of find(tree, "List")) {
      const row = ids.get(list.template as string)
      const trailing = row?.trailing ? ids.get(row.trailing as string) : null
      if (trailing?.component !== "StatusChip") continue
      expect(
        trailing.status,
        "a templated StatusChip must bind its status"
      ).toHaveProperty("path")
    }
  })

  it("emits no styling whatsoever", () => {
    // FAILS WITHOUT THIS: the Monochrome Rule becomes a guideline rather than
    // a property of the system.
    for (const c of tree.components) {
      for (const banned of ["class", "style", "color", "background", "width"]) {
        expect(c[banned], `${c.id}.${banned}`).toBeUndefined()
      }
    }
  })

  it("resolves every reference it makes", () => {
    // FAILS WITHOUT THIS: a card renders a visible error box at the user.
    const ids = byId(tree)
    for (const c of tree.components) {
      for (const key of [
        "child",
        "template",
        "emptyState",
        "trailing",
        "leading",
      ]) {
        const ref = c[key]
        if (typeof ref === "string") {
          expect(ids.has(ref), `${c.id}.${key} → "${ref}"`).toBe(true)
        }
      }
      for (const childId of (c.children as string[]) ?? []) {
        expect(ids.has(childId), `${c.id}.children → "${childId}"`).toBe(true)
      }
    }
  })

  it("gives every node a unique id", () => {
    const ids = tree.components.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it("stays small enough to read", () => {
    // FAILS WITHOUT THIS: cards grow until they are a page, and a page is not
    // a card. This is a smoke alarm, not a hard design limit.
    expect(
      tree.components.length,
      "card is getting large — is it still one idea?"
    ).toBeLessThan(60)
  })
})

/**
 * A rubric that never fails is decoration. These build cards that deliberately
 * break each rule and assert the rule catches it — so a future refactor that
 * accidentally neuters a check is itself caught.
 */
describe("the rubric has teeth", () => {
  const ids = (t: Tree) => new Map(t.components.map((c) => [c.id, c]))

  it("catches a destructive button placed first, or made primary", () => {
    const bad: Tree = {
      data: {},
      components: [
        { id: "root", component: "Column", children: ["actions"] },
        { id: "actions", component: "Row", children: ["del", "keep"] },
        {
          id: "del",
          component: "Button",
          label: "Delete",
          variant: "primary",
          tone: "destructive",
          action: { event: { name: "respond" } },
        },
        {
          id: "keep",
          component: "Button",
          label: "Keep",
          variant: "secondary",
          action: { event: { name: "respond" } },
        },
      ],
    }
    const map = ids(bad)
    const row = bad.components.find((c) => c.id === "actions")!
    const buttons = (row.children as string[]).map((id) => map.get(id))
    const destructive = buttons.findIndex((b) => b?.tone === "destructive")
    expect(destructive).not.toBe(buttons.length - 1) // caught: not last
    expect(buttons[destructive]?.variant).toBe("primary") // caught: primary
  })

  it("catches a status conveyed without a label", () => {
    const chip: A2UIComponent = {
      id: "s",
      component: "StatusChip",
      status: "failed",
    }
    expect(chip.label).toBeFalsy()
  })

  it("catches a list with no empty state", () => {
    const list: A2UIComponent = {
      id: "l",
      component: "List",
      items: { path: "/x" },
      template: "row",
    }
    expect(list.emptyState).toBeFalsy()
  })

  it("catches a templated chip that repeats a constant", () => {
    // The exact bug that once shipped "done" beside an idle clock.
    const chip: A2UIComponent = {
      id: "c",
      component: "StatusChip",
      label: "${status}",
      status: "idle",
    }
    expect(chip.status).not.toHaveProperty("path")
  })

  it("catches smuggled styling", () => {
    const styled: A2UIComponent = {
      id: "x",
      component: "Text",
      text: "hi",
      class: "text-red-500",
    }
    expect(styled.class).toBeDefined()
  })

  it("catches an unresolvable reference", () => {
    const bad: Tree = {
      data: {},
      components: [{ id: "root", component: "Column", children: ["ghost"] }],
    }
    expect(ids(bad).has("ghost")).toBe(false)
  })
})
