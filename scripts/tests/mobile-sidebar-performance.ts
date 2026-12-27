#!/usr/bin/env bun
// The only app instrumentation is applied to served JS, never source or saved assets.
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { createHash } from "node:crypto"
import { chromium, type Page } from "playwright"
import { readComposerValue } from "./composerLocator"
import { preview } from "vite"

const args = new Map(
  Bun.argv.slice(2).map((arg) => {
    const i = arg.indexOf("=")
    return [
      arg.slice(2, i < 0 ? undefined : i),
      i < 0 ? "true" : arg.slice(i + 1),
    ]
  })
)
const mode = args.get("mode") ?? "baseline"
if (!["baseline", "after"].includes(mode))
  throw new Error("mode must be baseline or after")
const out = resolve(
  args.get("out") ?? `../evidence/mobile-sidebar-${mode}.json`
)
const buildDir = resolve(
  args.get("build-dir") ??
    (mode === "after" ? "build" : "../evidence/unfixed-simulator")
)
const sha =
  args.get("sha") ??
  (
    await readFile("../evidence/unfixed-simulator-source-sha.txt", "utf8")
  ).trim()
const cpu = Number(args.get("cpu") ?? 4)
const durationMs = Math.max(10_000, Number(args.get("duration-ms") ?? 12_000))
const oldId = "external:telegram-old-aaliyah-ledger"
const poison = "OLD_YEAR_2025_AALIYAH_PRIVATE_CONTENT"
const providers = { telegram: 439, whatsapp: 172, slack: 33, discord: 6 }

function metric(values: number[]) {
  const a = values.filter(Number.isFinite).sort((x, y) => x - y)
  const q = (n: number) => a[Math.floor((a.length - 1) * n)] ?? null
  return {
    count: a.length,
    p50: q(0.5),
    p95: q(0.95),
    max: a.at(-1) ?? null,
    total: a.reduce((x, y) => x + y, 0),
  }
}
function ensure(value: unknown, reason: string): asserts value {
  if (!value) throw new Error(reason)
}

export async function init(page: Page) {
  await page.addInitScript(
    ({ providers, oldId, poison }) => {
      const w = window as any
      const now = Date.UTC(2026, 8, 13, 18)
      const memory = (id: string, index: number, old = false) => ({
        id: `${id}-pair-${index}`,
        score: 1,
        vector_distance: 0.82,
        depth: 0,
        timestamp: new Date(
          now - (old ? 366 * 86400000 : index * 60000)
        ).toISOString(),
        input: [
          {
            type: "text",
            content: `${old ? poison : "Project delivery planning"} question ${index}: please review the status, owner and remaining work.`,
          },
        ],
        output: [
          {
            type: "text",
            content:
              `${old ? poison : "Project response"} ${index}: confirmed the task owner, reviewed the delivery schedule and documented the pending decisions. `.repeat(
                12
              ),
          },
        ],
      })
      const sessions: any[] = []
      const add = (
        id: string,
        title: string,
        provider: string,
        index: number,
        pinned = false
      ) => {
        const old = id === oldId
        const updatedAt = new Date(
          now - (old ? 366 * 86400000 : sessions.length * 60000)
        ).toISOString()
        sessions.push({
          id,
          type: provider === "ditto" ? "chat" : "external",
          title,
          status: "active",
          pinned,
          agentId: provider === "ditto" ? id : undefined,
          createdAt: new Date(now - 400 * 86400000).toISOString(),
          updatedAt,
          metadata:
            provider === "ditto"
              ? { source: "router" }
              : {
                  source: provider,
                  provider,
                  logoKey: provider,
                  connector: provider,
                  chat: title,
                  contactName: title,
                  contactHandle: old ? "aaliyah_legacy_handle" : undefined,
                  unreadCount: index % 41 === 0 ? 3 : 0,
                },
          messages: Array.from({ length: old ? 18 : 12 }, (_, i) =>
            memory(id, i, old)
          ),
          unreadCount: provider !== "ditto" && index % 41 === 0 ? 3 : 0,
        })
      }
      add("main", "Main Agent", "ditto", 0, true)
      for (let i = 1; i <= 140; i++)
        add(
          `router-agent-${i}`,
          `Router Agent ${String(i).padStart(3, "0")}`,
          "ditto",
          i,
          i === 73 || i === 119
        )
      for (const [provider, count] of Object.entries(providers)) {
        for (let i = 1; i <= count; i++)
          add(
            provider === "telegram" && i === count
              ? oldId
              : `external:${provider}-${i}`,
            provider === "telegram" && i === count
              ? "Aaliyah Ledger Old Telegram"
              : `${provider} Contact ${String(i).padStart(3, "0")}`,
            provider,
            i,
            provider === "telegram" ? i % 37 === 0 : i % 51 === 0
          )
      }
      const standaloneAgents = Array.from({ length: 105 }, (_, index) => ({
        id: "archive-agent-" + index,
        name: "Archive Specialist " + String(index).padStart(3, "0"),
        kind: "chat",
        mainThreadId: "archive-thread-" + index,
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 0,
        metadata: {},
        connections: [],
        createdAt: new Date(now - 400 * 86400000).toISOString(),
        updatedAt: new Date(now - (400 + index) * 86400000).toISOString(),
        lastActivityAt: new Date(now - (400 + index) * 86400000).toISOString(),
      }))
      sessions.sort(
        (a, b) =>
          b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id)
      )
      const orgSessions = sessions.slice(0, 67).map((session, index) => ({
        ...session,
        id: `org-${session.id}`,
        agentId: session.agentId ? `org-${session.agentId}` : undefined,
        title: `Organization ${session.title}`,
        pinned: index < 13,
        unreadCount: index % 3 === 0 ? 2 : 0,
      }))
      const fixture = (w.__mobileFixture = {
        sessions,
        orgSessions,
        standaloneAgents,
        handled: 0,
        revision: 0,
        selected: "main",
      })
      const probe: any = (w.__mobileProbe = {
        phase: "initial-load",
        boundaries: [{ name: "initial-load", t: 0 }],
        requests: [],
        longTasks: [],
        keys: [],
        events: [],
        processed: [],
        emitted: [],
        patches: {},
        errors: [],
      })
      w.__mobilePhase = (name: string) => {
        probe.phase = name
        probe.boundaries.push({ name, t: performance.now() })
      }
      // Measure the raw payload before the real app's Zod parsing discards fields.
      w.__mobilePayload = (value: any) => {
        const text = JSON.stringify(value) ?? ""
        const ids = new Set<string>()
        let contentBytes = 0
        const visit = (x: any) => {
          if (!x || typeof x !== "object") return
          if (
            (Array.isArray(x.input) && Array.isArray(x.output)) ||
            (typeof x.content === "string" && x.role)
          ) {
            ids.add(x.id ?? x.messageID ?? `anonymous-${ids.size}`)
            contentBytes += new TextEncoder().encode(JSON.stringify(x)).length
          }
          for (const v of Object.values(x))
            if (typeof v === "object") {
              if (Array.isArray(v)) v.forEach(visit)
              else visit(v)
            }
        }
        visit(value)
        return {
          bodyBytes: new TextEncoder().encode(text).length,
          messageRecords: ids.size,
          contentBytes,
          poisonOccurrences: text.split(poison).length - 1,
          messageIds: [...ids],
        }
      }
      w.__mobileRecord = (
        path: string,
        options: any,
        response: any,
        fixtureHandled: boolean
      ) => {
        probe.requests.push({
          path,
          method: options.method ?? "GET",
          status: response.status ?? 0,
          handled: !!response.handled,
          fixture: fixtureHandled,
          t: performance.now(),
          phase: probe.phase,
          ...w.__mobilePayload(response.body),
        })
      }
      const response = (body: any, status = 200) => {
        fixture.handled++
        return { handled: true, status, body, delayMs: 15 }
      }
      w.__dittoFixtureHandle = (path: string, options: any = {}) => {
        const u = new URL(path, location.origin),
          p = u.searchParams
        const method = options.method ?? "GET"
        if (u.pathname.includes("/chat-sidebar")) {
          const requestedProvider = p.get("provider") ?? ""
          if (
            ![
              "",
              "ditto",
              "inference",
              "telegram",
              "whatsapp",
              "slack",
              "discord",
              "googlemessages",
            ].includes(requestedProvider)
          )
            return response({ error: "unsupported provider" }, 400)
          for (const key of ["cursor", "pinnedCursor", "agentCursor"]) {
            const raw = p.get(key)
            if (!raw) continue
            try {
              const cursor = JSON.parse(atob(raw))
              if (!cursor.id || !cursor.time || !cursor.lane)
                throw new Error("invalid cursor")
            } catch {
              return response({ error: "invalid cursor" }, 400)
            }
          }
        }
        const scopedRows =
          p.get("kg") === "app_omniaura_simulator" ? orgSessions : sessions
        if (method === "PATCH" && /\/sessions\/[^/]+$/.test(u.pathname)) {
          const id = decodeURIComponent(u.pathname.split("/sessions/")[1])
          const item = scopedRows.find((session) => session.id === id)
          if (!item) return response({ error: "not found" }, 404)
          const patch =
            typeof options.body === "string"
              ? JSON.parse(options.body)
              : options.body
          for (const key of ["pinned", "status", "title"])
            if (patch?.[key] !== undefined) item[key] = patch[key]
          fixture.revision++
          return response({ ...item, messages: undefined })
        }
        if (
          method === "POST" &&
          u.pathname.includes("/chat-sidebar/items/") &&
          u.pathname.endsWith("/read")
        ) {
          const id = decodeURIComponent(
            u.pathname.split("/items/")[1].slice(0, -5)
          )
          const item = scopedRows.find((session) => session.id === id)
          const body =
            typeof options.body === "string"
              ? JSON.parse(options.body)
              : options.body
          const expected = item
            ? btoa(
                JSON.stringify({
                  id,
                  scope: p.get("kg") ?? "",
                  at: item.updatedAt,
                })
              )
            : ""
          if (!item || body?.readToken !== expected)
            return response({ error: "invalid frontier" }, 400)
          item.unreadCount = 0
          fixture.revision++
          return response({
            id,
            provider: item.metadata?.provider ?? "ditto",
            marked: true,
            readAt: item.updatedAt,
            unreadMessages: 0,
            item: {
              ...item,
              messages: undefined,
              provider: item.metadata?.provider ?? "ditto",
              unread: false,
              unreadMessages: 0,
              readToken: expected,
            },
          })
        }
        if (method !== "GET") return null
        const cap = (fallback: number, max: number) =>
          Math.min(
            max,
            Math.max(1, Number(p.get("limit") ?? fallback) || fallback)
          )
        const cursor = Math.max(0, Number(p.get("cursor") ?? 0) || 0)
        if (/^\/api\/v3\/users\/[^/]+\/sessions$/.test(u.pathname)) {
          const limit = cap(50, 50),
            rows = sessions
          return response({
            items: rows.slice(cursor, cursor + limit),
            nextCursor:
              cursor + limit < rows.length ? String(cursor + limit) : "",
          })
        }
        if (/^\/api\/v2\/users\/[^/]+\/conversations$/.test(u.pathname)) {
          const id = p.get("session_id") || "main",
            rows = sessions.find((s) => s.id === id)?.messages ?? [],
            limit = cap(5, 5)
          return response({
            items: rows.slice(cursor, cursor + limit),
            nextCursor:
              cursor + limit < rows.length ? String(cursor + limit) : "",
          })
        }
        if (/^\/api\/v5\/agents\/[^/]+\/chat\/messages$/.test(u.pathname)) {
          const agentId = decodeURIComponent(u.pathname.split("/")[4]),
            time = new Date(now).toISOString()
          return response({
            items: Array.from({ length: 50 }, (_, i) => ({
              type: "message",
              id: `${agentId}-queue-${i}`,
              messageID: `${agentId}-queue-${i}`,
              agentID: agentId,
              threadID: agentId,
              graphID: "",
              status: i === 0 ? "running" : i === 1 ? "queued" : "completed",
              role: "user",
              content:
                `Router task ${i}: verify results and send the reviewed report. `.repeat(
                  6
                ),
              createdAt: time,
              updatedAt: time,
            })),
          })
        }
        if (u.pathname.includes("/chat-sidebar")) {
          const scope = p.get("kg") ?? ""
          const provider = (s: any) => s.metadata?.provider ?? "ditto"
          const rows = (
            scope === "app_omniaura_simulator"
              ? orgSessions
              : scope
                ? []
                : sessions
          ).filter((s: any) => s.status === "active")
          const providerRows = rows.filter(
            (s: any) => !p.get("provider") || provider(s) === p.get("provider")
          )
          const metadata = (s: any) => {
            const { messages: _messages, ...item } = s
            return {
              ...item,
              provider: provider(s),
              kgID: scope,
              lastActivityAt: s.updatedAt,
              unread: s.unreadCount > 0,
              unreadMessages: s.unreadCount,
              readToken: btoa(
                JSON.stringify({ id: s.id, scope, at: s.updatedAt })
              ),
              metadata: { ...s.metadata, unreadCount: undefined },
            }
          }
          const agentsFor = (items: any[]) =>
            items
              .filter((s) => s.agentId)
              .map((s: any) => ({
                id: s.agentId,
                name: s.title,
                kind: s.id === "main" ? "main" : "chat",
                mainThreadId: s.id,
                kgId: scope,
                status: s.status,
                pinned: s.pinned,
                threadCount: 1,
                metadata: {},
                connections: [],
                createdAt: s.createdAt,
                updatedAt: s.updatedAt,
                lastActivityAt: s.updatedAt,
              }))
          const summary = () => {
            const groups = new Map<string, any>()
            for (const s of providerRows) {
              const key = provider(s),
                group = groups.get(key) ?? {
                  provider: key,
                  total: 0,
                  pinned: 0,
                  unread: 0,
                  unreadMessages: 0,
                }
              group.total++
              group.pinned += Number(s.pinned)
              group.unread += Number(s.unreadCount > 0)
              group.unreadMessages += s.unreadCount
              groups.set(key, group)
            }
            return {
              total: providerRows.length,
              agentsTotal:
                providerRows.filter((s) => !!s.agentId).length +
                (scope ? 0 : standaloneAgents.length),
              pinnedTotal: providerRows.filter((s) => s.pinned).length,
              unreadTotal: providerRows.filter((s) => s.unreadCount > 0).length,
              unreadMessages: providerRows.reduce(
                (n, s) => n + s.unreadCount,
                0
              ),
              providers: [...groups.values()],
            }
          }
          if (u.pathname.endsWith("/counts")) return response(summary())
          if (u.pathname.includes("/items/")) {
            const id = decodeURIComponent(u.pathname.split("/items/")[1]),
              agent =
                !scope && standaloneAgents.find((a) => a.mainThreadId === id),
              item =
                rows.find((s) => s.id === id) ??
                (agent
                  ? {
                      ...agent,
                      id: agent.mainThreadId,
                      agentId: agent.id,
                      title: agent.name,
                      type: "chat",
                      unreadCount: 0,
                    }
                  : undefined)
            return item
              ? response({ item: metadata(item), agents: agentsFor([item]) })
              : response({ error: "not found" }, 404)
          }
          const q = (p.get("q") ?? "").toLowerCase()
          const matching = providerRows.filter(
            (s) =>
              !q ||
              [
                s.title,
                s.metadata?.contactName,
                s.metadata?.contactHandle,
              ].some((v) =>
                String(v ?? "")
                  .toLowerCase()
                  .includes(q)
              )
          )
          const sorted = (items: any[]) =>
            [...items].sort(
              (a, b) =>
                b.updatedAt.localeCompare(a.updatedAt) ||
                b.id.localeCompare(a.id)
            )
          const token = (item: any, lane: string) =>
            btoa(
              JSON.stringify({
                id: item.id,
                time: item.updatedAt,
                scope,
                q,
                provider: p.get("provider") ?? "",
                lane,
              })
            )
          const slice = (
            items: any[],
            raw: string | null,
            limit: number,
            lane: string
          ) => {
            let ordered = sorted(items)
            if (raw) {
              const c = JSON.parse(atob(raw))
              if (
                c.scope !== scope ||
                c.q !== q ||
                c.provider !== (p.get("provider") ?? "") ||
                c.lane !== lane
              )
                throw new Error("fixture cursor scope mismatch")
              ordered = ordered.filter(
                (s) =>
                  s.updatedAt < c.time ||
                  (s.updatedAt === c.time && s.id < c.id)
              )
            }
            const page = ordered.slice(0, limit)
            return {
              items: page.map(metadata),
              nextCursor:
                ordered.length > limit ? token(page.at(-1), lane) : "",
            }
          }
          if (u.pathname.endsWith("/unread")) {
            const unread = matching.filter((s) => s.unreadCount > 0),
              page = slice(unread, p.get("cursor"), cap(50, 100), "unread")
            return response({
              ...page,
              agents: agentsFor(page.items),
              total: unread.length,
              unreadMessages: unread.reduce((n, s) => n + s.unreadCount, 0),
            })
          }
          const pinnedRows = matching.filter((s) => s.pinned),
            pinned = slice(
              pinnedRows,
              p.get("pinnedCursor"),
              Math.min(50, Math.max(1, Number(p.get("pinnedLimit") ?? 10))),
              "pinned"
            )
          const recent = slice(
            matching.filter((s) => !s.pinned),
            p.get("cursor"),
            cap(50, 100),
            "recent"
          )
          // Backend contract (chat_sidebar.go chatSidebarAgentsForItems): the
          // agents of the returned rows, plus standalone agents ONLY for a
          // search, one fixed page (sidebarAgentLimit) per agentCursor. There
          // is no agentLimit and no default agent lane.
          const matchingAgents =
            !scope && q
              ? standaloneAgents.filter((agent) =>
                  agent.name.toLowerCase().includes(q)
                )
              : []
          const agentPage = slice(
            matchingAgents,
            q ? p.get("agentCursor") : null,
            100,
            "agent"
          )
          const pagedAgents = agentPage.items.map((item) =>
            matchingAgents.find((agent) => agent.id === item.id)
          )
          return response({
            ...recent,
            pinned: {
              ...pinned,
              total: pinnedRows.length,
              returned: pinned.items.length,
              hasMore: !!pinned.nextCursor,
            },
            agents: [
              ...agentsFor([...recent.items, ...pinned.items]),
              ...pagedAgents,
            ],
            agentNextCursor: agentPage.nextCursor,
          })
        }
        return null
      }
      new PerformanceObserver((list) => {
        for (const e of list.getEntries())
          probe.longTasks.push({ t: e.startTime, duration: e.duration })
      }).observe({ type: "longtask", buffered: true })
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as PerformanceEventTiming[])
          if (e.name.startsWith("key") || e.name === "input")
            probe.events.push({
              t: e.startTime,
              name: e.name,
              inputDelay: e.processingStart - e.startTime,
              duration: e.duration,
            })
      }).observe({
        type: "event",
        buffered: true,
        durationThreshold: 16,
      } as PerformanceObserverInit)
      document.addEventListener(
        "keydown",
        (event) => {
          const t = event.timeStamp,
            phase = probe.phase,
            target = event.target as HTMLElement
          const trusted = event.isTrusted,
            composer = ["message-textarea", "chat-composer-textarea"].includes(
              target?.getAttribute("data-testid") ?? ""
            )
          requestAnimationFrame(() => {
            const channel = new MessageChannel()
            channel.port1.onmessage = () => {
              probe.keys.push({
                t,
                phase,
                trusted,
                composer,
                delay: performance.now() - t,
              })
              channel.port1.close()
              channel.port2.close()
            }
            channel.port2.postMessage(null)
          })
        },
        true
      )
      w.__mobileProcessed = (method: string, conversation: any, plan: any) => {
        if (probe.phase !== "event+typing") return
        probe.processed.push({
          t: performance.now(),
          method,
          id: plan.sessionId,
          content: plan.content,
          streaming: conversation.isSessionStreaming(
            plan.sessionId,
            plan.graphId
          ),
        })
      }
    },
    { providers, oldId, poison, mode }
  )
}

export async function instrument(page: Page) {
  const patches: Record<string, any> = {}
  await page.route("**/assets/*.js", async (route) => {
    const name = new URL(route.request().url()).pathname.split("/").at(-1)!
    if (
      !name.startsWith("mockFetchDittoAPI-") &&
      !name.startsWith("mockFetch-") &&
      !name.startsWith("app-shell-")
    )
      return route.continue()
    const response = await route.fetch()
    let body = await response.text()
    patches[name] = {
      sha256: createHash("sha256").update(body).digest("hex"),
      hooks: [],
    }
    if (name.startsWith("mockFetchDittoAPI-")) {
      const marker =
        /const (\w+) = requestPathFor\(url\);\n\t\tconst (\w+) = firstHandled\(handleSimulatorRequest\(\1, options\)\) \?\? await handleRestViaScenarioSim\(\1, options\) \?\? \{ handled: false \};/
      ensure(
        marker.test(body),
        "Simulator fetch marker missing; refuse uninstrumented run"
      )
      body = body.replace(
        marker,
        (_all, requestPath, simulatorResponse) =>
          `const ${requestPath} = requestPathFor(url);\n\t\tconst __fixture = globalThis.__dittoFixtureHandle?.(${requestPath}, options);\n\t\tconst ${simulatorResponse} = __fixture ?? firstHandled(handleSimulatorRequest(${requestPath}, options)) ?? await handleRestViaScenarioSim(${requestPath}, options) ?? { handled: false };\n\t\tglobalThis.__mobileRecord?.(${requestPath}, options, ${simulatorResponse}, !!__fixture);`
      )
      patches[name].hooks.push("raw-logical-response")
    } else if (name.startsWith("mockFetch-")) {
      const marker =
        /const (\w+) = new URL\(url\);\n\tconst (\w+) = \1\.pathname \+ \1\.search;\n\tconst (\w+) = options\.method \?\? "GET";/
      ensure(marker.test(body), "Raw mutation fetch marker missing")
      body = body.replace(
        marker,
        (_all, parsed, pathName, method) =>
          "const " +
          parsed +
          " = new URL(url);\n\tconst " +
          pathName +
          " = " +
          parsed +
          ".pathname + " +
          parsed +
          ".search;\n\tconst " +
          method +
          ' = options.method ?? "GET";' +
          "if(" +
          method +
          "!=='GET'){let fixture=globalThis.__dittoFixtureHandle?.(" +
          pathName +
          "," +
          "options" +
          ");if(fixture?.handled){globalThis.__mobileRecord(" +
          pathName +
          "," +
          "options" +
          ",fixture,true);return new Response(JSON.stringify(fixture.body),{status:fixture.status,headers:{'content-type':'application/json'}})}}"
      )
      patches[name].hooks.push("raw-mutation-response")
    } else {
      const marker =
        /queryStates: \(\) => (\w+)\.getQueryCache\(\)\.getAll\(\)\.map/
      ensure(marker.test(body), "Query snapshot marker missing")
      body = body.replace(
        marker,
        (_all, q) =>
          `queryStates: () => (globalThis.__mobileQueryClient = ${q}, ${q}).getQueryCache().getAll().map`
      )
      patches[name].hooks.push("query-cache")
      for (const method of [
        "startRemoteStream",
        "appendRemoteStream",
        "finishRemoteStream",
      ]) {
        const re = new RegExp(
          `(\\w+)\\.${method}\\((\\w+)\\.sessionId,[^()]+\\)`
        )
        ensure(re.test(body), `Router processing marker missing: ${method}`)
        body = body.replace(
          re,
          (call, c, p) =>
            `(${call},globalThis.__mobileProcessed("${method}",${c},${p}))`
        )
        patches[name].hooks.push(method)
      }
    }
    await route.fulfill({
      response,
      body,
      headers: { ...response.headers(), "content-type": "text/javascript" },
    })
  })
  return patches
}

export async function cacheSnapshot(page: Page) {
  return page.evaluate(() => {
    const w = window as any
    w.__dittoSimulator.queryStates()
    if (!w.__mobileQueryClient) throw new Error("Cache hook not exercised")
    return w.__mobileQueryClient
      .getQueryCache()
      .getAll()
      .map((q: any) => {
        const data = q.state.data,
          pages = data?.pages ?? [],
          items = [
            ...new Map(
              [
                ...pages.flatMap((p: any) => [
                  ...(p.items ?? []),
                  ...(p.pinned?.items ?? []),
                ]),
                ...(data?.item ? [data.item] : []),
              ].map((item: any) => [item.id, item])
            ).values(),
          ] as any[]
        return {
          queryKey: q.queryKey,
          status: q.state.status,
          fetchStatus: q.state.fetchStatus,
          observers: q.getObserversCount(),
          pages: pages.length,
          items: items.length,
          ids: items.map((x: any) => x.id),
          pinnedIds: items.filter((x: any) => x.pinned).map((x: any) => x.id),
          ...w.__mobilePayload(data),
        }
      })
  })
}
async function phase(page: Page, name: string) {
  await page.evaluate((name) => (window as any).__mobilePhase(name), name)
}

async function run() {
  await mkdir(dirname(out), { recursive: true })
  const server = args.get("url")
    ? null
    : await preview({
        configFile: false,
        build: { outDir: buildDir },
        preview: {
          host: "127.0.0.1",
          port: Number(process.env.SIMULATOR_PORT ?? 0),
          strictPort: true,
        },
      })
  const addr = server?.httpServer.address()
  const url =
    args.get("url") ??
    `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}/`
  const ready =
    process.env.SIMULATOR_READY_FILE ??
    resolve(dirname(out), "mobile-simulator-ready.txt")
  await writeFile(ready, `${url}\n`)
  console.log(`Simulator ready: ${url} (${ready})`)
  const browser = await chromium.launch({ headless: true })
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  })
  const page = await context.newPage(),
    cdp = await context.newCDPSession(page)
  const errors: string[] = []
  page.on("pageerror", (e) => errors.push(e.message))
  const consoleErrors: string[] = []
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text())
  })
  let networkCount = 0,
    transferredEncodedBytes = 0
  await cdp.send("Network.enable")
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu })
  cdp.on("Network.loadingFinished", (e) => {
    networkCount++
    transferredEncodedBytes += e.encodedDataLength
  })
  const patches = await instrument(page)
  await init(page)
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 })
    await page.waitForFunction(
      () =>
        !!(window as any).__dittoSimulator &&
        !!document.querySelector("#main-content"),
      undefined,
      { timeout: 45000 }
    )
    for (let i = 0; i < 4; i++) {
      const close = page.getByRole("button", { name: "Close", exact: true })
      if (!(await close.count())) break
      await close.first().click({ force: true })
      await page.waitForTimeout(100)
    }
    await page.getByLabel("Open menu", { exact: true }).click()
    await page.waitForSelector('[data-thread-drawer-panel="true"]')
    if (mode === "baseline")
      await page.waitForFunction(
        () => {
          const w = window as any
          return (
            w.__mobileProbe.requests.filter((r: any) =>
              /\/sessions\?/.test(r.path)
            ).length >= Math.ceil(w.__mobileFixture.sessions.length / 50)
          )
        },
        undefined,
        { timeout: 45000 }
      )
    else await page.waitForTimeout(1500)
    await page.waitForTimeout(500)
    const initialCache = await cacheSnapshot(page)
    const initialRequests = await page.evaluate(() =>
      (window as any).__mobileProbe.requests.slice()
    )
    console.log(
      `Initial cache captured: ${initialCache.length} queries, ${initialRequests.length} logical requests`
    )
    await page.screenshot({ path: out.replace(/\.json$/, "-initial.png") })

    // Validate controls against the same instrumented transport using a uniquely matched route.
    await phase(page, "instrumentation-self-test")
    const selfTest = await page.evaluate(async () => {
      const w = window as any,
        sim = w.__dittoSimulator
      const before = w.__mobileProbe.requests.filter(
        (r: any) => r.path === "/api/v5/features"
      ).length
      await sim.refetchFeatures()
      const after = w.__mobileProbe.requests.filter(
        (r: any) => r.path === "/api/v5/features"
      ).length
      const t = performance.now()
      while (performance.now() - t < 90) {}
      return {
        route: "/api/v5/features",
        before,
        after,
        delta: after - before,
        longTaskStart: t,
        controls:
          typeof sim.emitChatFrame === "function" &&
          typeof sim.queryStates === "function",
      }
    })
    await page.waitForTimeout(200)
    const longTaskSelfTest = await page.evaluate(
      (t) =>
        (window as any).__mobileProbe.longTasks.some(
          (e: any) => e.t <= t + 5 && e.t + e.duration >= t + 85
        ),
      selfTest.longTaskStart
    )
    ensure(longTaskSelfTest, "Longtask control not observed")

    // Mobile drawer traps focus while open. Close it as a real user must;
    // its sidebar subtree remains mounted, retaining query subscriptions.
    await page.keyboard.press("Escape")
    await page.waitForSelector('[data-thread-drawer-panel="true"]', {
      state: "detached",
    })
    const composer = page.getByTestId("message-textarea")
    await composer.waitFor({ state: "visible", timeout: 10000 })
    await composer.click()
    if (args.has("profile")) {
      await cdp.send("Profiler.enable")
      await cdp.send("Profiler.start")
    }
    await phase(page, "event+typing")
    await page.evaluate(
      ({ durationMs }) => {
        const w = window as any,
          p = w.__mobileProbe,
          start = performance.now()
        let seq = 0,
          terminal = 0
        const emit = (type: string, n: number, content = "") => {
          const id = `router-agent-${n}`
          const frame = {
            type,
            eventID: `mobile-${seq++}`,
            topic: `user:sim-user-001`,
            graphID: "",
            threadID: id,
            agentID: id,
            chatAgentID: id,
            streamID: `stream-${n}`,
            turnID: `turn-${n}`,
            content,
            data: { content },
            createdAt: new Date().toISOString(),
          }
          p.emitted.push({
            t: performance.now(),
            type,
            accepted: w.__dittoSimulator.emitChatFrame(frame),
          })
        }
        for (let n = 1; n <= 80; n++)
          emit("stream.start", n, `Router task ${n}`)
        const timer = setInterval(() => {
          const elapsed = performance.now() - start
          if (elapsed >= durationMs) {
            clearInterval(timer)
            p.deliveryEnd = performance.now()
            return
          }
          // Ten deltas each 100ms: 100/s target, report actual elapsed delivery rate.
          for (let j = 0; j < 10; j++)
            emit("chat.content", (seq % 80) + 1, `token-${seq} `)
          if (Math.floor(elapsed / 500) > terminal) {
            terminal = Math.floor(elapsed / 500)
            const n = (terminal % 80) + 1
            const row = w.__mobileFixture.sessions.find(
              (s: any) => s.id === "router-agent-" + n
            )
            row.unreadCount += 1
            row.updatedAt = new Date(
              Date.UTC(2026, 8, 13, 18) + terminal * 1000
            ).toISOString()
            emit("stream.done", n)
            emit("stream.start", n, `Next Router task ${n}`)
          }
        }, 100)
        p.deliveryStart = start
      },
      { durationMs }
    )
    const typingStart = Date.now()
    let sent = 0
    while (Date.now() - typingStart < durationMs) {
      await page.keyboard.type("mobile latency sample ", { delay: 55 })
      sent += 22
    }
    await page.waitForFunction(
      () => (window as any).__mobileProbe.deliveryEnd,
      undefined,
      { timeout: 20000 }
    )
    await page.waitForTimeout(500)
    const beforeOpenCache = await cacheSnapshot(page)
    const beforeOpenRequests = await page.evaluate(() =>
      (window as any).__mobileProbe.requests.slice()
    )
    const typed = await readComposerValue(composer)
    if (args.has("profile")) {
      const { profile } = await cdp.send("Profiler.stop")
      await writeFile(out + ".cpuprofile", JSON.stringify(profile))
    }
    console.log(
      `Typing finished: ${sent} sent, ${typed.length} composer characters`
    )

    await phase(page, "old-search/open")
    await page.getByLabel("Open menu", { exact: true }).click()
    await page
      .locator('[data-thread-drawer-panel="true"]')
      .getByRole("button", { name: "Search", exact: true })
      .click()
    const search = page.locator('input[placeholder*="Search"]').first()
    await search.waitFor({ state: "visible", timeout: 10000 })
    await search.fill(
      mode === "after" ? "aaliyah_legacy_handle" : "Aaliyah Ledger"
    )
    const result = page
      .getByText("Aaliyah Ledger Old Telegram", { exact: true })
      .first()
    await result.waitFor({ state: "visible", timeout: 15000 })
    const searchFound = await result.isVisible()
    const beforeSelection = await page.evaluate(
      () => (window as any).__mobileProbe.requests.length
    )
    await result.click()
    await page.waitForFunction(
      (id) =>
        (window as any).__mobileProbe.requests.some(
          (r: any) =>
            r.path.includes("/conversations") &&
            decodeURIComponent(r.path).includes(id)
        ),
      oldId,
      { timeout: 20000 }
    )
    await page.waitForTimeout(1500)
    const finalCache = await cacheSnapshot(page)
    const acceptance: Record<string, boolean> = {}
    if (mode === "after") {
      await page.waitForFunction(() => {
        const w = window as any
        const expected = w.__mobileFixture.sessions.filter(
          (s: any) => s.unreadCount > 0
        ).length
        return w.__mobileQueryClient
          .getQueryCache()
          .getAll()
          .some(
            (q: any) =>
              q.queryKey[1] === "" &&
              q.queryKey[3] === "counts" &&
              q.state.data?.unreadTotal === expected
          )
      })
      acceptance.realtimeUnreadCounts = true
      acceptance.nameSearchDoesNotFetchMemoryContent = !(await page.evaluate(
        () =>
          (window as any).__mobileProbe.requests.some((r: any) =>
            r.path.includes("/memories/search-with-details")
          )
      ))
      await phase(page, "pagination-and-scope")
      const counts = await page.evaluate(() => {
        const client = (window as any).__mobileQueryClient
        const entry = client
          .getQueryCache()
          .getAll()
          .find(
            (q: any) =>
              q.queryKey[0] === "sessions" &&
              q.queryKey[1] === "" &&
              q.queryKey[3] === "counts"
          )
        return entry?.state.data
      })
      acceptance.authoritativeTotal = counts?.total === 791
      acceptance.independentAgentTotal = counts?.agentsTotal === 246
      acceptance.authoritativeProviders = Object.entries(providers).every(
        ([provider, total]) =>
          counts?.providers?.find((row: any) => row.provider === provider)
            ?.total === total
      )
      acceptance.initialRecentBound = initialCache
        .filter((q: any) => q.queryKey[3] === "recent")
        .every((q: any) => q.pages === 1 && q.items <= 51)
      acceptance.initialPinnedBound = initialCache
        .filter((q: any) => q.queryKey[3] === "pinned")
        .every((q: any) => q.pages === 1 && q.pinnedIds.length <= 10)
      await page.getByLabel("Open menu", { exact: true }).click()
      const drawer = page.locator('[data-thread-drawer-panel="true"]')
      await drawer
        .getByRole("button", { name: "Load older pinned chats", exact: true })
        .click()
      await page.waitForFunction(() => {
        const q = (window as any).__mobileQueryClient
          .getQueryCache()
          .getAll()
          .find((q: any) => q.queryKey[3] === "pinned")
        return q?.state.data?.pages?.length === 2
      })
      await drawer
        .getByRole("button", { name: "Load older chats", exact: true })
        .click()
      await page.waitForFunction(() => {
        const q = (window as any).__mobileQueryClient
          .getQueryCache()
          .getAll()
          .find((q: any) => q.queryKey[3] === "recent")
        return q?.state.data?.pages?.length === 2
      })
      const expanded = await cacheSnapshot(page)
      acceptance.explicitRecentPagination = expanded.some(
        (q: any) =>
          q.queryKey[3] === "recent" && q.pages === 2 && q.items >= 100
      )
      acceptance.pinnedOverflowAccessible = expanded.some(
        (q: any) =>
          q.queryKey[3] === "pinned" &&
          q.pinnedIds.length === counts.pinnedTotal
      )
      const retained = await page.evaluate(
        () =>
          (window as any).__mobileQueryClient
            .getQueryCache()
            .getAll()
            .find((q: any) => q.queryKey[3] === "counts")?.state.data?.total
      )
      acceptance.paginationDoesNotChangeCount = retained === counts.total
      const telegramFolder = drawer.locator(
        'button[aria-controls="connector-folder-connector:telegram"]'
      )
      if ((await telegramFolder.getAttribute("aria-expanded")) === "false")
        await telegramFolder.click()
      const oldRow = drawer
        .getByLabel("Aaliyah Ledger Old Telegram", { exact: true })
        .first()
      await oldRow
        .getByRole("button", { name: "Pin agent", exact: true })
        .click()
      await page.waitForFunction(
        () =>
          (window as any).__mobileFixture.sessions.find((s: any) =>
            s.id.includes("old-aaliyah")
          )?.pinned
      )
      await page.waitForFunction(
        (expected) =>
          (window as any).__mobileQueryClient
            .getQueryCache()
            .getAll()
            .some(
              (q: any) =>
                q.queryKey[1] === "" &&
                q.queryKey[3] === "counts" &&
                q.state.data?.pinnedTotal === expected
            ),
        counts.pinnedTotal + 1
      )
      acceptance.pinMutationCount = true
      await oldRow
        .getByRole("button", { name: "Unpin agent", exact: true })
        .click()
      await page.waitForFunction(
        (expected) =>
          (window as any).__mobileQueryClient
            .getQueryCache()
            .getAll()
            .some(
              (q: any) =>
                q.queryKey[1] === "" &&
                q.queryKey[3] === "counts" &&
                q.state.data?.pinnedTotal === expected
            ),
        counts.pinnedTotal
      )
      acceptance.unpinMutationCount = true
      const unreadRow = drawer
        .getByLabel("telegram Contact 041", { exact: true })
        .first()
      await unreadRow.click()
      await page.waitForFunction(
        () =>
          (window as any).__mobileFixture.sessions.find(
            (s: any) => s.id === "external:telegram-41"
          )?.unreadCount === 0
      )
      await page.waitForFunction(
        (expected) =>
          (window as any).__mobileQueryClient
            .getQueryCache()
            .getAll()
            .some(
              (q: any) =>
                q.queryKey[1] === "" &&
                q.queryKey[3] === "counts" &&
                q.state.data?.unreadTotal === expected
            ),
        counts.unreadTotal - 1
      )
      acceptance.selectedReadUpdatesCounts = true
      await page.getByLabel("Open menu", { exact: true }).click()
      await page.evaluate(() =>
        (window as any).__dittoSimulator.selectDittosGraph("omniaura")
      )
      await page.waitForFunction(() =>
        (window as any).__mobileQueryClient
          .getQueryCache()
          .getAll()
          .some(
            (q: any) =>
              q.queryKey[1] === "app_omniaura_simulator" &&
              q.queryKey[3] === "counts" &&
              q.state.data?.total === 67
          )
      )
      const orgCache = await cacheSnapshot(page)
      acceptance.orgCountsIsolated = orgCache.some(
        (q: any) =>
          q.queryKey[1] === "app_omniaura_simulator" &&
          q.queryKey[3] === "recent" &&
          q.ids.length > 0 &&
          q.ids.every((id: string) => id.startsWith("org-"))
      )
      acceptance.oldSelectionNotVisibleInOrg = !(await drawer
        .getByText("Aaliyah Ledger Old Telegram", { exact: true })
        .count())
      await page.evaluate(() =>
        (window as any).__dittoSimulator.selectDittosGraph("main")
      )
      await page.waitForFunction(() =>
        (window as any).__mobileQueryClient
          .getQueryCache()
          .getAll()
          .some(
            (q: any) =>
              q.queryKey[1] === "" &&
              q.queryKey[3] === "counts" &&
              q.state.data?.total === 791 &&
              q.getObserversCount() > 0
          )
      )
      acceptance.returnToPersonalCounts = true
      const pageTwoTitle = await page.evaluate(() => {
        const q = (window as any).__mobileQueryClient
          .getQueryCache()
          .getAll()
          .find((q: any) => q.queryKey[1] === "" && q.queryKey[3] === "recent")
        return q.state.data.pages[1].items.find((s: any) =>
          s.id.startsWith("router-agent-")
        ).title
      })
      await drawer.getByLabel(pageTwoTitle, { exact: true }).first().click()
      const selectedTitle = page
        .getByText(pageTwoTitle, { exact: true })
        .first()
      await selectedTitle.waitFor()
      await page.evaluate(() => {
        const w = window as any
        const frame = {
          topic: "user:sim-user-001",
          graphID: "",
          threadID: "unknown-new-router",
          agentID: "unknown-new-router",
          streamID: "page2-stability",
          turnID: "page2-stability",
        }
        w.__dittoSimulator.emitChatFrame({
          ...frame,
          type: "stream.start",
          eventID: "page2-start",
          content: "New task",
        })
        w.__dittoSimulator.emitChatFrame({
          ...frame,
          type: "stream.done",
          eventID: "page2-done",
        })
      })
      await page.waitForTimeout(2000)
      acceptance.pageTwoSelectionSurvivesUnknownTerminal =
        await selectedTitle.isVisible()
      const connectorUpdate = await page.evaluate(() => {
        const w = window as any
        const row = w.__mobileFixture.sessions.find(
          (s: any) => s.id.startsWith("external:telegram-") && !s.unreadCount
        )
        row.unreadCount = 1
        const requestStart = w.__mobileProbe.requests.length
        for (let index = 0; index < 25; index++) {
          w.__dittoSimulator.emitChatFrame({
            topic: "user:sim-user-001",
            type: "connector.threads.updated",
            graphID: "",
            eventID: `connector-sidebar-${index}`,
            data: { provider: "telegram", sessionIDs: [row.id] },
          })
        }
        return {
          requestStart,
          expectedUnread: w.__mobileFixture.sessions.filter(
            (s: any) => s.unreadCount > 0
          ).length,
        }
      })
      await page.waitForFunction(
        (expected) =>
          (window as any).__mobileQueryClient
            .getQueryCache()
            .getAll()
            .some(
              (q: any) =>
                q.queryKey[1] === "" &&
                q.queryKey[3] === "counts" &&
                q.state.data?.unreadTotal === expected
            ),
        connectorUpdate.expectedUnread
      )
      const connectorRequests = await page.evaluate(
        (start) => (window as any).__mobileProbe.requests.slice(start),
        connectorUpdate.requestStart
      )
      acceptance.connectorUpdateRefreshesUnread = true
      acceptance.connectorBurstCoalesced =
        connectorRequests.filter((r: any) => r.path.includes("/chat-sidebar"))
          .length < 12
      acceptance.connectorUpdateDoesNotFetchBodies = !connectorRequests.some(
        (r: any) =>
          r.path.includes("/conversations") || r.path.includes("/chat/messages")
      )
      await page.getByLabel("Open menu", { exact: true }).click()
      await drawer.getByRole("button", { name: "Search", exact: true }).click()
      const agentSearch = page.locator('input[placeholder*="Search"]').first()
      await agentSearch.fill("Archive Specialist")
      await page
        .getByText("Archive Specialist 000", { exact: true })
        .first()
        .waitFor()
      // The first search page carries 100 standalone agents (000-099); one
      // agentCursor page brings the remaining five.
      await page
        .getByText("Archive Specialist 099", { exact: true })
        .first()
        .waitFor()
      await page
        .getByRole("button", { name: "Load more agents", exact: true })
        .click()
      await page
        .getByText("Archive Specialist 104", { exact: true })
        .first()
        .waitFor()
      acceptance.standaloneAgentSearchPagination = true
      const agentRequests = await page.evaluate(
        () => (window as any).__mobileProbe.requests
      )
      acceptance.agentSearchDoesNotLoadBodies = !agentRequests.some(
        (r: any) =>
          (r.path.includes("/conversations") ||
            r.path.includes("/chat/messages")) &&
          r.path.includes("archive-")
      )
      await page
        .getByText("Archive Specialist 104", { exact: true })
        .first()
        .click()
      await page.waitForFunction(() =>
        (window as any).__mobileProbe.requests.some(
          (r: any) =>
            r.path.includes("/conversations") &&
            r.path.includes("archive-thread-104")
        )
      )
      acceptance.standaloneAgentOpensOnDemand = true
    }
    const probe = await page.evaluate(() => (window as any).__mobileProbe)
    const fixtureSummary = await page.evaluate(() => {
      const w = window as any,
        s = w.__mobileFixture.sessions
      return {
        totalSessions: s.length,
        pinnedIds: s.filter((x: any) => x.pinned).map((x: any) => x.id),
        unreadIds: s
          .filter((x: any) => x.unreadCount > 0)
          .map((x: any) => x.id),
        ...w.__mobilePayload(s),
      }
    })
    await page.screenshot({ path: out.replace(/\.json$/, "-old-open.png") })
    const phaseFor = (t: number) =>
      probe.boundaries.filter((b: any) => b.t <= t).at(-1)?.name ??
      "initial-load"
    const phaseMetrics = Object.fromEntries(
      [
        "initial-load",
        "instrumentation-self-test",
        "event+typing",
        "old-search/open",
      ].map((name) => {
        const requests = probe.requests.filter((r: any) => r.phase === name)
        const cats: Record<string, any> = {}
        for (const r of requests) {
          const category = r.path.includes("/chat-sidebar")
            ? "sidebarMetadata"
            : r.path.includes("/sessions")
              ? "legacySessionLists"
              : r.path.includes("/chat/messages")
                ? "agentQueueHistory"
                : r.path.includes("/conversations")
                  ? "selectedHistory"
                  : "other"
          const c = (cats[category] ??= {
            requests: 0,
            logicalBytes: 0,
            messageRecords: 0,
            poisonOccurrences: 0,
          })
          c.requests++
          c.logicalBytes += r.bodyBytes
          c.messageRecords += r.messageRecords
          c.poisonOccurrences += r.poisonOccurrences
        }
        const events = probe.events.filter((e: any) => phaseFor(e.t) === name)
        return [
          name,
          {
            requests: requests.length,
            categories: cats,
            longTasks: metric(
              probe.longTasks
                .filter((e: any) => phaseFor(e.t) === name)
                .map((e: any) => e.duration)
            ),
            keyTimestampToAfterPaintMs: metric(
              probe.keys
                .filter((e: any) => e.phase === name && e.composer)
                .map((e: any) => e.delay)
            ),
            eventTimingInputDelayMs: metric(
              events.map((e: any) => e.inputDelay)
            ),
            eventTimingDurationMs: metric(events.map((e: any) => e.duration)),
          },
        ]
      })
    )
    const starts = probe.emitted.filter((e: any) => e.type === "stream.start"),
      deltas = probe.emitted.filter((e: any) => e.type === "chat.content"),
      terminals = probe.emitted.filter((e: any) => e.type === "stream.done")
    const processed = (method: string) =>
      probe.processed.filter((e: any) => e.method === method)
    const oldRequests = probe.requests
      .slice(beforeSelection)
      .filter(
        (r: any) =>
          r.path.includes("/conversations") &&
          decodeURIComponent(r.path).includes(oldId)
      )
    const checks = {
      ...acceptance,
      controlsSeen: selfTest.controls,
      queryCacheObserved: initialCache.some(
        (q: any) => q.queryKey[0] === "sessions" && q.items > 0
      ),
      longTaskSelfTest,
      routeSelfTest: selfTest.delta === 1,
      ...(mode === "baseline"
        ? {
            exactInitialPageCount:
              initialRequests.filter((r: any) => r.path.includes("/sessions"))
                .length === Math.ceil(fixtureSummary.totalSessions / 50),
            fullLegacyPayloadObserved: initialRequests.some(
              (r: any) =>
                r.path.includes("/sessions") && r.poisonOccurrences > 0
            ),
          }
        : {
            noUnselectedOldContent: beforeOpenRequests.every(
              (r: any) => r.poisonOccurrences === 0
            ),
            noLegacyPageDrain: initialRequests.every(
              (r: any) => !r.path.includes("/sessions")
            ),
            noQueueHistoryStorm: beforeOpenRequests.every(
              (r: any) =>
                !r.path.includes("/chat/messages") ||
                r.path.includes("/agents/main/chat/messages")
            ),
          }),
      trustedComposerKeys:
        probe.keys.filter(
          (k: any) => k.phase === "event+typing" && k.composer && k.trusted
        ).length > 100,
      typingAccepted: typed.includes("mobile latency sample"),
      sustainedOverlapMs:
        Math.min(
          probe.deliveryEnd,
          ...[
            probe.keys
              .filter((k: any) => k.phase === "event+typing" && k.composer)
              .at(-1)?.t ?? 0,
          ]
        ) -
        Math.max(
          probe.deliveryStart,
          probe.keys.find((k: any) => k.phase === "event+typing" && k.composer)
            ?.t ?? Infinity
        ),
      allFramesAccepted: probe.emitted.every((e: any) => e.accepted),
      startsProcessed:
        processed("startRemoteStream").length === starts.length &&
        processed("startRemoteStream").every((e: any) => e.streaming),
      deltasProcessed:
        processed("appendRemoteStream").length === deltas.length &&
        processed("appendRemoteStream").every((e: any) => e.streaming),
      terminalsProcessed:
        processed("finishRemoteStream").length === terminals.length &&
        processed("finishRemoteStream").every((e: any) => !e.streaming),
      oldContactSearchFound: searchFound,
      boundedSelectedOpen:
        oldRequests.length === 1 && oldRequests[0]?.messageRecords === 5,
      oldSelectedCache: finalCache.some(
        (q: any) => q.queryKey.includes(oldId) && q.messageRecords === 5
      ),
    }
    const evidence = {
      sourceSha: sha,
      mode,
      buildDir,
      url,
      cpuThrottle: cpu,
      viewport: { width: 390, height: 844, deviceScaleFactor: 3 },
      patches,
      workload: {
        providers,
        routerAgents: 140,
        streamedAgents: 80,
        pageCap: 50,
        queuePageCap: 50,
        selectedHistoryPageCap: 5,
        durationMs,
        fixture: fixtureSummary,
      },
      checks,
      selfTest,
      phaseMetrics,
      network: {
        requests: networkCount,
        transferredEncodedBytes,
        logicalResponseBytes: probe.requests.reduce(
          (n: number, r: any) => n + r.bodyBytes,
          0
        ),
      },
      router: {
        attempted: probe.emitted.length,
        accepted: probe.emitted.filter((e: any) => e.accepted).length,
        starts: starts.length,
        deltas: deltas.length,
        terminals: terminals.length,
        processedStarts: processed("startRemoteStream").length,
        processedDeltas: processed("appendRemoteStream").length,
        processedTerminals: processed("finishRemoteStream").length,
        elapsedMs: probe.deliveryEnd - probe.deliveryStart,
        actualDeltasPerSecond:
          (deltas.length * 1000) / (probe.deliveryEnd - probe.deliveryStart),
      },
      initialCache,
      beforeOpenCache,
      finalCache,
      beforeOpenRequestCount: beforeOpenRequests.length,
      oldSelectedRequests: oldRequests,
      pulseAvailable: await page.evaluate(
        () => !!(window as any).__SOLID_PULSE__
      ),
      errors,
      consoleErrors: consoleErrors.slice(0, 12),
      raw: probe,
      limitations: [
        "Simulator raw logical JSON bytes are not backend transferred bytes. CDP encoded bytes count local assets; mocks bypass network.",
        "Fixture bytes/serialization instrumentation add observer overhead. Compare only runs with matching fixtures, throttle and instrumentation; report actual delivered event rates.",
        "event.timeStamp starts at browser-dispatched input; rAF -> MessageChannel approximates post-paint scheduling, not physical display scanout.",
        "Event Timing is censored below 16ms and duration is quantized; only reported events enter its percentiles.",
        "Processed frames mean downstream stream reducer called plus streaming state checked, not durable backend persistence.",
        "Stateful mock assertions cover unread, pins, paging and org transitions; their opaque token encoding is synthetic and does not substitute for real database and authenticated preview QA.",
      ],
    }
    await writeFile(out, JSON.stringify(evidence, null, 2) + "\n")
    console.log(
      JSON.stringify(
        { out, checks, phaseMetrics, router: evidence.router },
        null,
        2
      )
    )
    for (const [name, pass] of Object.entries(checks))
      ensure(
        typeof pass === "number" ? pass >= 10000 : pass,
        `Baseline validity check failed: ${name}`
      )
    ensure(errors.length === 0, `Browser errors: ${errors.join("; ")}`)
  } catch (error) {
    await page
      .screenshot({ path: out.replace(/\.json$/, "-failure.png") })
      .catch(() => {})
    await writeFile(
      out.replace(/\.json$/, "-failure.json"),
      JSON.stringify(
        {
          error: String(error),
          errors,
          consoleErrors: consoleErrors.slice(0, 12),
          url,
          patches,
          state: await page
            .evaluate(() => ({
              probe: (window as any).__mobileProbe,
              body: document.body.innerText.slice(0, 3500),
              drawer: document.querySelector(
                '[data-thread-drawer-panel="true"]'
              )?.outerHTML,
            }))
            .catch(() => null),
        },
        null,
        2
      )
    )
    throw error
  } finally {
    await context.close()
    await browser.close()
    await server?.close()
  }
}
if (import.meta.main) await run()
