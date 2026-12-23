import type { LibraryItem, LibrarySource } from "@/api/library"
import { isPublishALinkScenario } from "./simulatorScenario"

/**
 * In-memory `/api/v5/library` for the simulator, mirroring the backend
 * contract: items are per graph and newest-activity first, hidden items are
 * listed only with `includeHidden=true`, a switched-off source lists nothing,
 * and the source switch is per account. The main graph starts with a
 * realistic set of Google Drive files an agent opened, created and edited in
 * chats; other graphs start empty.
 */
interface MockResult {
  handled: true
  status: number
  body: unknown
}

const HOUR = 3_600_000
const DAY = 24 * HOUR

type Fixture = {
  externalId: string
  name: string
  mimeType: string
  fileType: LibraryItem["fileType"]
  kind: LibraryItem["lastActivityKind"]
  ageMs: number
  favorite?: boolean
  hidden?: boolean
}

const DOC = "application/vnd.google-apps.document"
const SHEET = "application/vnd.google-apps.spreadsheet"
const SLIDES = "application/vnd.google-apps.presentation"

const DRIVE_FIXTURES: Fixture[] = [
  {
    externalId: "1QpXm4dLaunchBriefQ4",
    name: "Q4 Launch Brief",
    mimeType: DOC,
    fileType: "document",
    kind: "edited",
    ageMs: 2 * HOUR,
    favorite: true,
  },
  {
    externalId: "1SbRevenueModel2026",
    name: "Revenue model FY26",
    mimeType: SHEET,
    fileType: "spreadsheet",
    kind: "opened",
    ageMs: 5 * HOUR,
  },
  {
    externalId: "1PdInvestorUpdateSep",
    name: "Investor update: September",
    mimeType: SLIDES,
    fileType: "presentation",
    kind: "created",
    ageMs: 26 * HOUR,
  },
  {
    externalId: "1PfVendorContractAcme",
    name: "Acme vendor agreement (signed).pdf",
    mimeType: "application/pdf",
    fileType: "pdf",
    kind: "opened",
    ageMs: 2 * DAY + 3 * HOUR,
  },
  {
    externalId: "1ImHeroMockupV3",
    name: "hero-mockup-v3.png",
    mimeType: "image/png",
    fileType: "image",
    kind: "opened",
    ageMs: 3 * DAY,
  },
  {
    externalId: "1DcHiringPlanEng",
    name: "Engineering hiring plan",
    mimeType: DOC,
    fileType: "document",
    kind: "edited",
    ageMs: 4 * DAY,
  },
  {
    externalId: "1ShCustomerInterviews",
    name: "Customer interview tracker",
    mimeType: SHEET,
    fileType: "spreadsheet",
    kind: "edited",
    ageMs: 6 * DAY,
    favorite: true,
  },
  {
    externalId: "1DcMeetingNotesWeekly",
    name: "Weekly sync: meeting notes with a long title that has to wrap across two lines",
    mimeType: DOC,
    fileType: "document",
    kind: "opened",
    ageMs: 9 * DAY,
  },
  {
    externalId: "1PfResearchPaperLLM",
    name: "Long-context retrieval (paper).pdf",
    mimeType: "application/pdf",
    fileType: "pdf",
    kind: "opened",
    ageMs: 15 * DAY,
  },
  {
    externalId: "1ImTeamOffsitePhoto",
    name: "team-offsite.jpg",
    mimeType: "image/jpeg",
    fileType: "image",
    kind: "opened",
    ageMs: 21 * DAY,
  },
  {
    externalId: "1DcOldDraftArchived",
    name: "Old pricing draft",
    mimeType: DOC,
    fileType: "document",
    kind: "opened",
    ageMs: 40 * DAY,
    hidden: true,
  },
]

function webUrl(fixture: Fixture): string {
  switch (fixture.mimeType) {
    case DOC:
      return `https://docs.google.com/document/d/${fixture.externalId}/edit`
    case SHEET:
      return `https://docs.google.com/spreadsheets/d/${fixture.externalId}/edit`
    case SLIDES:
      return `https://docs.google.com/presentation/d/${fixture.externalId}/edit`
    default:
      return `https://drive.google.com/file/d/${fixture.externalId}/view`
  }
}

function seed(): LibraryItem[] {
  const now = Date.now()
  return DRIVE_FIXTURES.map((fixture, index) => {
    const at = new Date(now - fixture.ageMs).toISOString()
    return {
      id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      provider: "google_drive",
      externalId: fixture.externalId,
      name: fixture.name,
      mimeType: fixture.mimeType,
      fileType: fixture.fileType,
      webUrl: webUrl(fixture),
      lastActivityKind: fixture.kind,
      firstActivityAt: new Date(now - fixture.ageMs - 3 * DAY).toISOString(),
      lastActivityAt: at,
      lastThreadId: "sim-session-1",
      threadIds: ["sim-session-1"],
      favorite: fixture.favorite ?? false,
      hidden: fixture.hidden ?? false,
    }
  })
}

const graphs = new Map<string, LibraryItem[]>()
const sourceEnabled = new Map<string, boolean>()

export function resetMockLibrary(): void {
  graphs.clear()
  sourceEnabled.clear()
}

const itemsFor = (kg: string): LibraryItem[] => {
  let items = graphs.get(kg)
  if (!items) {
    // publish-a-link films a Library of Ditto's own documents only.
    items =
      (kg === "" || kg === "main") && !isPublishALinkScenario() ? seed() : []
    graphs.set(kg, items)
  }
  return items
}

const reply = (status: number, body: unknown): MockResult => ({
  handled: true,
  status,
  body,
})

function sources(kg: string): LibrarySource[] {
  const enabled = sourceEnabled.get("google_drive") ?? true
  return [
    {
      provider: "google_drive",
      label: "Google Drive",
      enabled,
      itemCount: itemsFor(kg).filter((item) => !item.hidden).length,
    },
  ]
}

export function handleMockLibrary(
  path: string,
  options: { method?: string; body?: unknown } = {}
): MockResult | null {
  const url = new URL(path, "https://simulator.local")
  if (!url.pathname.startsWith("/api/v5/library/")) return null
  const method = options.method ?? "GET"
  const body = (options.body ?? {}) as Record<string, unknown>
  const kg = url.searchParams.get("graph") ?? ""
  const params = url.searchParams

  if (url.pathname === "/api/v5/library/items" && method === "GET") {
    const includeHidden = params.get("includeHidden") === "true"
    const favorites = params.get("favorites") === "true"
    const types = (params.get("type") ?? "").split(",").filter(Boolean)
    const q = (params.get("q") ?? "").trim().toLowerCase()
    const limit = Math.min(Number(params.get("limit")) || 50, 100)
    const offset = Number(params.get("cursor") || 0) || 0
    const enabled = sourceEnabled.get("google_drive") ?? true
    const matching = enabled
      ? itemsFor(kg)
          .filter((item) => includeHidden || !item.hidden)
          .filter((item) => !favorites || item.favorite)
          .filter((item) => types.length === 0 || types.includes(item.fileType))
          .filter((item) => !q || item.name.toLowerCase().includes(q))
          .sort(
            (left, right) =>
              Date.parse(right.lastActivityAt) - Date.parse(left.lastActivityAt)
          )
      : []
    const page = matching.slice(offset, offset + limit)
    return reply(200, {
      items: page,
      nextCursor:
        offset + limit < matching.length ? String(offset + limit) : "",
      sources: sources(kg),
    })
  }

  const item = url.pathname.match(/^\/api\/v5\/library\/items\/([^/]+)$/)
  if (item && method === "PATCH") {
    const id = decodeURIComponent(item[1])
    const target = itemsFor(kg).find((candidate) => candidate.id === id)
    if (!target) return reply(404, { message: "library item not found" })
    if (typeof body.favorite === "boolean") target.favorite = body.favorite
    if (typeof body.hidden === "boolean") target.hidden = body.hidden
    return reply(200, target)
  }

  if (url.pathname === "/api/v5/library/sources" && method === "GET") {
    return reply(200, { sources: sources(kg) })
  }

  const source = url.pathname.match(/^\/api\/v5\/library\/sources\/([^/]+)$/)
  if (source && method === "PUT") {
    const provider = decodeURIComponent(source[1])
    if (provider !== "google_drive")
      return reply(404, { message: "unknown library source" })
    if (typeof body.enabled !== "boolean")
      return reply(400, { message: "enabled is required" })
    sourceEnabled.set(provider, body.enabled)
    return reply(200, sources(kg)[0])
  }

  return reply(404, { message: "not found" })
}
