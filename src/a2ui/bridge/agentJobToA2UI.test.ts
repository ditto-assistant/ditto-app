import { describe, expect, it } from "vitest"
import catalog from "../catalog/ditto.catalog.json"
import {
  type AgentJobBridgeInput,
  agentJobToA2UI,
  formatRuntime,
} from "./agentJobToA2UI"

const base: AgentJobBridgeInput = {
  job: {
    id: "job-1",
    status: "running",
    title: "Add retry + error states to the agent tasks list",
    prompt: "Add retry…",
    pipelineLabel: "Ditto Code",
    awaitingApproval: false,
    paused: false,
    attempt: 1,
    maxAttempts: 3,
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
}

const known = new Set(Object.keys(catalog.components))

/** Every emitted component must be a real catalog component with a unique id. */
function assertCatalogValid(components: { id: string; component: string }[]) {
  for (const c of components) {
    expect(known.has(c.component), `${c.component} not in catalog`).toBe(true)
  }
  const ids = components.map((c) => c.id)
  expect(new Set(ids).size, `duplicate ids: ${ids}`).toBe(ids.length)
}

/** Every emitted component must satisfy the catalog's required fields. */
function assertRequiredFields(components: Record<string, unknown>[]) {
  for (const c of components) {
    const schema = catalog.components[
      c.component as keyof typeof catalog.components
    ] as unknown as { allOf: { required?: string[] }[] }
    const required = schema.allOf.at(-1)?.required ?? []
    for (const field of required) {
      expect(
        c[field],
        `${c.component}#${c.id} is missing required "${field}"`
      ).not.toBeUndefined()
    }
  }
}

/** Every child/template reference must resolve within the emitted tree. */
function assertRefsResolve(components: Record<string, unknown>[]) {
  const ids = new Set(components.map((c) => c.id as string))
  const refKeys = ["child", "template", "emptyState", "trailing", "leading"]
  for (const c of components) {
    for (const key of refKeys) {
      const v = c[key]
      if (typeof v === "string") {
        expect(ids.has(v), `${c.id}.${key} → missing "${v}"`).toBe(true)
      }
    }
    if (Array.isArray(c.children)) {
      for (const childId of c.children as string[]) {
        expect(
          ids.has(childId),
          `${c.id}.children → missing "${childId}"`
        ).toBe(true)
      }
    }
    // Accordion panels reference children too.
    if (Array.isArray(c.items) && c.component === "Accordion") {
      for (const panel of c.items as { child: string }[]) {
        expect(
          ids.has(panel.child),
          `${c.id} panel → missing "${panel.child}"`
        ).toBe(true)
      }
    }
  }
}

function all(input: AgentJobBridgeInput) {
  const { components } = agentJobToA2UI(input)
  assertCatalogValid(components as never)
  assertRequiredFields(components as never)
  assertRefsResolve(components as never)
  return components
}

describe("agentJobToA2UI", () => {
  it("produces a valid, self-consistent tree for a minimal job", () => {
    const components = all(base)
    expect(components[0].id).toBe("root")
  })

  it("stays valid across every status", () => {
    for (const status of [
      "pending",
      "running",
      "completed",
      "failed",
      "cancelled",
    ] as const) {
      all({ ...base, job: { ...base.job, status } })
    }
  })

  it("expresses state as a glyph + label, never colour alone", () => {
    const chip = all({
      ...base,
      job: { ...base.job, status: "failed" },
    }).find((c) => c.id === "jobStatus")
    expect(chip?.component).toBe("StatusChip")
    expect(chip?.label).toBe("failed")
    expect(chip?.status).toBe("failed")
    // The surface this replaces used bespoke Tailwind colour classes; nothing
    // emitted here may carry styling at all.
    for (const c of all(base)) {
      expect(c.class).toBeUndefined()
      expect(c.color).toBeUndefined()
    }
  })

  it("surfaces approval and paused as distinct states", () => {
    const approval = all({
      ...base,
      job: { ...base.job, awaitingApproval: true },
    }).find((c) => c.id === "jobStatus")
    expect(approval?.status).toBe("needs-approval")

    const paused = all({ ...base, job: { ...base.job, paused: true } }).find(
      (c) => c.id === "jobStatus"
    )
    expect(paused?.label).toBe("paused")
  })

  it("never hides an automatic retry", () => {
    const attempt = all({
      ...base,
      job: { ...base.job, attempt: 2, maxAttempts: 3 },
    }).find((c) => c.id === "jobAttempt")
    expect(attempt?.label).toBe("Attempt 2 of 3")
  })

  it("renders produced files as openable references, not a count", () => {
    const components = all({
      ...base,
      artifacts: [
        { fileId: "f_1", label: "report.md", caption: "Updated" },
        { fileId: "f_2", label: "notes.md" },
      ],
    })
    const files = components.filter((c) => c.component === "FileRefCard")
    expect(files.map((f) => f.fileId)).toEqual(["f_1", "f_2"])
    // No model-authored URL exists on this path either.
    for (const f of files) expect(f.url).toBeUndefined()
  })

  it("shows an empty state rather than an empty box when nothing was produced", () => {
    const components = all(base)
    expect(components.find((c) => c.id === "jobFilesEmpty")).toBeTruthy()
  })

  it("gives each activity row its own status glyph", () => {
    const { components, data } = agentJobToA2UI({
      ...base,
      events: [
        { id: "e1", label: "Cloned repo", status: "complete" },
        { id: "e2", label: "Running tests", status: "working" },
        { id: "e3", label: "Lint", status: "failed" },
      ],
    })
    expect((data.events as { status: string }[]).map((e) => e.status)).toEqual([
      "done",
      "working",
      "failed",
    ])
    // Bound, so a row's glyph matches its own state instead of a constant.
    const chip = components.find((c) => c.id === "jobActivityChip")
    expect(chip?.status).toEqual({ path: "status" })
    assertRefsResolve(components as never)
  })

  it("omits usage entirely when the job reported none", () => {
    const components = all(base)
    expect(components.find((c) => c.id === "jobUsageTable")).toBeUndefined()
    const accordion = components.find((c) => c.component === "Accordion")
    expect(accordion).toBeTruthy()
    expect((accordion!.items as { id: string }[]).map((i) => i.id)).toEqual([
      "files",
      "activity",
    ])
  })

  it("renders usage as a table when the job reported some", () => {
    const { components, data } = agentJobToA2UI({
      ...base,
      job: {
        ...base.job,
        modelCalls: 12,
        inputTokens: 1000,
        outputTokens: 500,
        totalTokens: 1500,
        estimatedCostMillicents: 250,
        runtimeSeconds: 64,
      },
    })
    assertRefsResolve(components as never)
    const usage = data.usage as { label: string; value: string }[]
    expect(usage.find((u) => u.label === "Runtime")?.value).toBe("1m 04s")
    expect(usage.find((u) => u.label === "Est. cost")?.value).toBe("$0.003")
  })

  it("emits actions as events the host already handles, and mutates nothing", () => {
    const components = all({
      ...base,
      job: { ...base.job, awaitingApproval: true, status: "pending" },
    })
    const byId = (id: string) => components.find((c) => c.id === id)
    expect(byId("jobApprove")?.action).toEqual({
      event: { name: "approve", context: { jobId: "job-1" } },
    })
    // Destructive is a tone, not a bespoke red button.
    expect(byId("jobDelete")?.tone).toBe("destructive")
    expect(byId("jobDelete")?.variant).toBe("secondary")
  })

  it("offers no mutating actions to a viewer who cannot mutate", () => {
    const components = all({
      ...base,
      capabilities: { canMutate: false, canControlRun: true },
    })
    expect(components.find((c) => c.component === "Button")).toBeUndefined()
  })

  it("hides run controls for job kinds that do not support them", () => {
    const components = all({
      ...base,
      capabilities: { canMutate: true, canControlRun: false },
    })
    expect(components.find((c) => c.id === "jobPause")).toBeUndefined()
    // Stop is still offered — it is not a Ditto Code-only control.
    expect(components.find((c) => c.id === "jobStop")).toBeTruthy()
  })

  it("shows an error as a callout carrying its code", () => {
    const error = all({
      ...base,
      job: {
        ...base.job,
        status: "failed",
        errorMessage: "Runner failed to start",
        errorCode: "RUNNER_BOOT",
      },
    }).find((c) => c.id === "jobError")
    expect(error?.component).toBe("Callout")
    expect(error?.title).toContain("RUNNER_BOOT")
    expect(error?.body).toBe("Runner failed to start")
  })

  it("is deterministic — the same job yields the same tree", () => {
    expect(JSON.stringify(agentJobToA2UI(base))).toBe(
      JSON.stringify(agentJobToA2UI(base))
    )
  })
})

describe("formatRuntime", () => {
  it("formats compactly and refuses to invent a duration", () => {
    expect(formatRuntime(0)).toBe("—")
    expect(formatRuntime(45)).toBe("45s")
    expect(formatRuntime(64)).toBe("1m 04s")
    expect(formatRuntime(7_380)).toBe("2h 03m")
    expect(formatRuntime(Number.NaN)).toBe("—")
  })
})

describe("activity is opt-in", () => {
  it("omits activity entirely when the host renders it natively", () => {
    // AgentEventLog stays native; the bridge must not emit a competing,
    // information-losing list just because it could.
    const components = all({ ...base, events: undefined })
    expect(components.find((c) => c.id === "jobActivityList")).toBeUndefined()
    const accordion = components.find((c) => c.component === "Accordion")
    expect(accordion).toBeTruthy()
    expect((accordion!.items as { id: string }[]).map((i) => i.id)).toEqual([
      "files",
    ])
  })

  it("distinguishes 'no events yet' from 'not shown here'", () => {
    const components = all({ ...base, events: [] })
    expect(components.find((c) => c.id === "jobActivityEmpty")).toBeTruthy()
  })
})

describe("panels are omitted rather than emitted empty", () => {
  it("emits no Accordion at all when the host renders both panels natively", () => {
    // The catalog requires an Accordion to have >= 1 panel, so emitting an
    // empty one would be catalog-invalid.
    const components = all({ ...base, artifacts: undefined, events: undefined })
    expect(components.find((c) => c.component === "Accordion")).toBeUndefined()
    expect(components.find((c) => c.id === "jobFilesBody")).toBeUndefined()
  })

  it("still renders the header, task and actions with no panels", () => {
    const components = all({ ...base, artifacts: undefined, events: undefined })
    expect(components.find((c) => c.id === "jobStatus")).toBeTruthy()
    expect(components.find((c) => c.id === "jobTask")).toBeTruthy()
    expect(components.find((c) => c.id === "jobDelete")).toBeTruthy()
  })
})

describe("head/foot split", () => {
  const full = {
    ...base,
    job: { ...base.job, modelCalls: 3, totalTokens: 10, runtimeSeconds: 5 },
    artifacts: undefined,
    events: undefined,
  }

  it("puts identity in the head and controls in the foot", () => {
    const head = all({ ...full, part: "head" })
    const foot = all({ ...full, part: "foot" })

    expect(head.find((c) => c.id === "jobStatus")).toBeTruthy()
    expect(head.find((c) => c.id === "jobTask")).toBeTruthy()
    // Controls must NOT appear in the head, or they would render above the
    // host's native panels.
    expect(head.find((c) => c.component === "Button")).toBeUndefined()
    expect(head.find((c) => c.id === "jobUsageTable")).toBeUndefined()

    expect(foot.find((c) => c.id === "jobDelete")).toBeTruthy()
    expect(foot.find((c) => c.id === "jobUsageTable")).toBeTruthy()
    expect(foot.find((c) => c.id === "jobStatus")).toBeUndefined()
  })

  it("loses nothing across the split", () => {
    const ids = (part: "head" | "foot") =>
      all({ ...full, part }).map((c) => c.id)
    const combined = new Set([...ids("head"), ...ids("foot")])
    for (const c of all({ ...full, part: "all" })) {
      expect(combined.has(c.id), `${c.id} missing from both halves`).toBe(true)
    }
  })

  it("keeps the error with the job's identity, not with its controls", () => {
    const withError = { ...full, job: { ...full.job, errorMessage: "boom" } }
    expect(
      all({ ...withError, part: "head" }).find((c) => c.id === "jobError")
    ).toBeTruthy()
    expect(
      all({ ...withError, part: "foot" }).find((c) => c.id === "jobError")
    ).toBeUndefined()
  })
})
