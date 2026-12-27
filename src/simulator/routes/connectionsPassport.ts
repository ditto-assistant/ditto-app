/**
 * Settings → Import and Export & backup (the memory passport), plus the
 * Privacy & account deletion request.
 *
 * Jobs advance one step per poll, the way the real background worker does:
 * an import goes parsing → preview_ready, then committing → done after the
 * visitor commits; an export goes running → done. The finished export
 * downloads as a small signed-manifest JSON file built in the page, so the
 * save never leaves the demo.
 */
import { PassportVendorIDSchema } from "@/api/passport"
import {
  DEMO_CHATGPT_IMPORT_COUNTS,
  DEMO_CHATGPT_IMPORT_SAMPLE,
  markDemoChatGPTImported,
  resetDemoChatGPTImport,
} from "../demoChatGPTImport"
import {
  HOME_CHATS,
  HOME_IMPORT_COUNTS,
  isChatGPTImportScenario,
} from "../scenarios/chatgptImport"
import { simulatorDemoMode } from "../simulatorScenario"
import { failure, reply, route, type SimulatorRoute } from "./router"

type PassportSample = {
  session_id: string
  title: string
  memories: number
  snippet: string
  timestamp: string
}

type PassportJob = {
  id: string
  kind: "import" | "export"
  vendor: string
  status: "parsing" | "preview_ready" | "committing" | "running" | "done"
  counts: {
    memories: number
    subjects: number
    subject_links: number
    sessions: number
    flagged: number
  }
  imported: number
  skipped: number
  errors: number
  error: string
  sample: PassportSample[]
  output_bytes: number
  created_at: string
  updated_at: string
  kg?: string
}

const PASSPORT_KID = "sim-passport-2026-09"
const PASSPORT_BASE_TIME = Date.parse("2026-09-25T17:00:00.000Z")

const IMPORT_SAMPLE: PassportSample[] = [
  {
    session_id: "import-onboarding-critique",
    title: "Onboarding flow critique",
    memories: 14,
    snippet:
      "Step three asks for a workspace name before people know what a workspace is.",
    timestamp: "2026-06-03T15:20:00.000Z",
  },
  {
    session_id: "import-token-naming",
    title: "Naming the color tokens",
    memories: 9,
    snippet:
      "Semantic names first (surface, accent, danger), raw palette names only in the base layer.",
    timestamp: "2026-06-11T10:05:00.000Z",
  },
  {
    session_id: "import-research-synthesis",
    title: "Q2 research synthesis",
    memories: 21,
    snippet:
      "Five of eight interviewees export to Figma weekly; nobody uses the PDF export.",
    timestamp: "2026-07-01T18:42:00.000Z",
  },
  {
    session_id: "import-empty-states",
    title: "Empty state copy",
    memories: 6,
    snippet:
      "Say what will appear here and give one action, no illustrations of sad robots.",
    timestamp: "2026-07-14T13:30:00.000Z",
  },
  {
    session_id: "import-pricing-page",
    title: "Pricing page layout",
    memories: 11,
    snippet: "Three tiers side by side, annual toggle above the cards.",
    timestamp: "2026-08-02T09:12:00.000Z",
  },
]

const IMPORT_COUNTS = {
  memories: 128,
  subjects: 14,
  subject_links: 42,
  sessions: 23,
  flagged: 1,
}

const EXPORT_COUNTS = {
  memories: 33,
  subjects: 8,
  subject_links: 48,
  sessions: 0,
  flagged: 0,
}

const EMPTY_COUNTS = {
  memories: 0,
  subjects: 0,
  subject_links: 0,
  sessions: 0,
  flagged: 0,
}

let jobs = new Map<string, PassportJob>()
let jobCounter = 0
let clockTicks = 0

const nextTimestamp = () =>
  new Date(PASSPORT_BASE_TIME + ++clockTicks * 1000).toISOString()

/** Test hook: forget every job. */
export function resetSimulatorPassportJobs(): void {
  jobs = new Map()
  jobCounter = 0
  clockTicks = 0
  resetDemoChatGPTImport()
}

/** `?demo` ChatGPT imports tell the demo persona's story (demoChatGPTImport.ts). */
const demoChatGPT = (job: PassportJob) =>
  job.kind === "import" && job.vendor === "chatgpt" && simulatorDemoMode()

const newJob = (
  kind: PassportJob["kind"],
  vendor: string,
  status: PassportJob["status"],
  kg: string | null
): PassportJob => {
  jobCounter += 1
  const now = nextTimestamp()
  const job: PassportJob = {
    id: `sim-passport-${kind}-${jobCounter}`,
    kind,
    vendor,
    status,
    counts: { ...EMPTY_COUNTS },
    imported: 0,
    skipped: 0,
    errors: 0,
    error: "",
    sample: [],
    output_bytes: 0,
    created_at: now,
    updated_at: now,
    ...(kg ? { kg } : {}),
  }
  jobs.set(job.id, job)
  return job
}

const jobView = (job: PassportJob) => {
  const { kg: _kg, ...view } = job
  return {
    ...view,
    counts: { ...view.counts },
    sample: view.sample.map((sample) => ({ ...sample })),
  }
}

/** One background step per poll, so the UI walks through each state. */
const advance = (job: PassportJob) => {
  const demo = demoChatGPT(job)
  const home = demo && isChatGPTImportScenario()
  const counts = home
    ? HOME_IMPORT_COUNTS
    : demo
      ? DEMO_CHATGPT_IMPORT_COUNTS
      : IMPORT_COUNTS
  const sample = home
    ? HOME_CHATS
    : demo
      ? DEMO_CHATGPT_IMPORT_SAMPLE
      : IMPORT_SAMPLE
  // A first import from another assistant has no duplicates to skip.
  const skipped = demo ? 0 : 4
  const step: Partial<PassportJob> | null =
    job.status === "parsing"
      ? {
          status: "preview_ready",
          counts: { ...counts },
          sample: sample.map((item) => ({ ...item })),
        }
      : job.status === "committing"
        ? {
            status: "done",
            imported: counts.memories - skipped,
            skipped,
          }
        : job.status === "running"
          ? {
              status: "done",
              counts: { ...EXPORT_COUNTS },
              output_bytes: exportPayload(job).length,
            }
          : null
  if (step) Object.assign(job, step, { updated_at: nextTimestamp() })
  if (demo && step?.status === "done") markDemoChatGPTImported()
}

const exportPayload = (job: PassportJob) =>
  JSON.stringify(
    {
      format: "ditto-passport",
      version: 1,
      kid: PASSPORT_KID,
      job_id: job.id,
      graph: job.kg ?? "main",
      exported_at: job.created_at,
      owner: { name: "Maya Rivera", email: "maya@northstar.example" },
      counts: {
        memories: EXPORT_COUNTS.memories,
        subjects: EXPORT_COUNTS.subjects,
        subject_links: EXPORT_COUNTS.subject_links,
      },
      subjects: [
        "Northstar design system",
        "Onboarding redesign",
        "User research",
        "Pricing page",
      ],
      note: "Demo export. A real passport is a signed zip of your memories and subjects.",
    },
    null,
    2
  )

const graphParam = (query: URLSearchParams) => {
  const kg = query.get("kg")
  return kg && kg !== "main" ? kg : null
}

const notFound = () => failure(404, "Passport job not found")

export const passportRoutes: SimulatorRoute[] = [
  // Never send a real archive/password to a backend from the simulator, and
  // never pretend that a fixture response proves cryptographic decryption.
  route("POST", "/api/v5/passport/unlock", () =>
    reply(
      {
        status: 501,
        code: "passport_simulator_restore_unavailable",
        message:
          "Encrypted passport restore requires a preview or the real app.",
      },
      501
    )
  ),
  route("POST", "/api/v5/passport/import", ({ query, body }) => {
    const vendor = query.get("vendor") ?? ""
    if (!PassportVendorIDSchema.safeParse(vendor).success) {
      return failure(400, "Choose where this export came from")
    }
    if (!body.file) return failure(400, "Choose a file to import")
    return jobView(newJob("import", vendor, "parsing", graphParam(query)))
  }),
  route("GET", "/api/v5/passport/jobs/:jobID", ({ params }) => {
    const job = jobs.get(params.jobID)
    if (!job) return notFound()
    advance(job)
    return jobView(job)
  }),
  route("POST", "/api/v5/passport/jobs/:jobID/commit", ({ params }) => {
    const job = jobs.get(params.jobID)
    if (!job || job.kind !== "import") return notFound()
    if (job.status !== "preview_ready") {
      return failure(409, "This import is not ready to commit")
    }
    Object.assign(job, { status: "committing", updated_at: nextTimestamp() })
    return jobView(job)
  }),
  route("POST", "/api/v5/passport/export", ({ query }) =>
    jobView(newJob("export", "", "running", graphParam(query)))
  ),
  route("GET", "/api/v5/passport/export/:jobID/download", ({ params }) => {
    const job = jobs.get(params.jobID)
    if (!job || job.kind !== "export") return notFound()
    if (job.status !== "done") {
      return failure(409, "The export is still being prepared")
    }
    // Served as application/json: the router always answers with JSON, and a
    // JSON manifest is what this demo file honestly contains.
    return reply(JSON.parse(exportPayload(job)))
  }),
  route("GET", "/api/v5/passport/verification-key/:kid", ({ params }) =>
    params.kid === PASSPORT_KID
      ? {
          kid: PASSPORT_KID,
          algorithm: "Ed25519",
          public_key:
            "MCowBQYDK2VwAyEAZGVtby1wYXNzcG9ydC1rZXktbm90LXJlYWwtMDA=",
          status: "active",
        }
      : failure(404, "Unknown signing key")
  ),

  // Settings → Privacy & account. The demo account is shared by every visitor,
  // so the request is refused with a plain explanation instead of signing the
  // visitor out of a demo that would come back unchanged.
  route("DELETE", "/api/v2/users/:userId/account", () =>
    failure(
      403,
      "Account deletion is turned off in the demo. Nothing was deleted."
    )
  ),
]
