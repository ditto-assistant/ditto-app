/**
 * Settings → Apps: the GitHub, Slack, Discord and Google connect flows, plus
 * renaming a Composio account.
 *
 * Each connect button opens a popup at the URL `auth-url` returns and waits
 * for the provider's redirect page to report back with a code. The demo has
 * no provider, so the popup opens on a blank page and the simulator reports
 * back itself, on the same channel the real callback page uses (a window
 * message for Slack, Discord and Google, the callback BroadcastChannel for
 * GitHub). The hook then closes the popup and posts the code to `/callback`,
 * which completes the connection in memory, so the visitor never leaves the
 * page and the status handlers show the new connection.
 */
import { DiscordAuthorSchema } from "@/api/discord"
import { DISCORD_OAUTH_CALLBACK_MESSAGE_TYPE } from "@/lib/discordOAuth"
import {
  createGitHubCallbackMessage,
  GITHUB_CALLBACK_CHANNEL_NAME,
} from "@/lib/githubOAuth"
import { GOOGLE_OAUTH_CALLBACK_MESSAGE_TYPE } from "@/lib/googleOAuth"
import { SLACK_OAUTH_CALLBACK_MESSAGE_TYPE } from "@/lib/slackOAuth"
import {
  getSimulatorGoogleStatus,
  linkSimulatorGoogleAccount,
  removeSimulatorGoogleAccount,
  renameSimulatorGoogleAccount,
} from "../mockGoogleState"
import {
  checkDiscordCommandName,
  DEFAULT_DISCORD_COMMAND,
  suggestDiscordCommandName,
} from "@/lib/discordCommandName"
import {
  addSimulatorDiscordInstall,
  addSimulatorSlackInstall,
  findSimulatorDiscordInstall,
  resetSimulatorDiscordInstalls,
  setSimulatorDiscordCommand,
  simulatorDiscordCommand,
} from "../mockFetch"
import {
  getSimulatorDittoCodeInstallation,
  getSimulatorGitHubStatus,
  setSimulatorGitHubConnected,
} from "../simulatorGitHub"
import {
  simulatorConversationsBySession,
  simulatorSessions,
} from "../mockChatState"
import {
  setSimulatorComposioAlias,
  setSimulatorComposioDefault,
} from "./connectionsAppsState"
import { simulatorDiscordBot } from "./connectionsSecrets"
import {
  failure,
  noContent,
  parseSimulatorBody,
  reply,
  route,
  type SimulatorRoute,
} from "./router"

/** Where the connect popup lands while the simulator plays the provider. */
export const SIMULATOR_OAUTH_POPUP_URL = "about:blank"

/** Long enough for the hook to open its popup and attach its listener. */
const OAUTH_RETURN_DELAY_MS = 900

const CONNECTED_AT = "2026-09-24T16:30:00.000Z"

let oauthCounter = 0

const issueOAuthRequest = (provider: string) => {
  oauthCounter += 1
  return {
    state: `sim-${provider}-state-${oauthCounter}`,
    code: `sim-${provider}-code-${oauthCounter}`,
  }
}

const scheduleOAuthReturn = (deliver: () => void) => {
  if (typeof window === "undefined") return
  window.setTimeout(() => {
    try {
      deliver()
    } catch {
      // A closed or blocked popup already ended the flow; nothing to report.
    }
  }, OAUTH_RETURN_DELAY_MS)
}

const postCallbackToWindow = (message: Record<string, unknown>) =>
  scheduleOAuthReturn(() => window.postMessage(message, window.location.origin))

const hasCode = (body: Record<string, unknown>) =>
  typeof body.code === "string" && body.code.length > 0

const missingCode = () => failure(400, "Missing authorization code")

const BYOB_GUILD = { id: "1184420000000000077", name: "Northstar Builders" }
const byobGuildLooks = new Map<string, number>()

/** Fresh simulated Discord state: installs, commands and invite progress. */
export function resetSimulatorDiscord(): void {
  byobGuildLooks.clear()
  resetSimulatorDiscordInstalls()
}
const byobSecretMissing = () =>
  reply(
    {
      message:
        "That Discord bot credential isn't in your Secrets. Add it under Settings → Secrets → Add secret → Discord.",
      code: "discord_byob_secret_missing",
      action: "update_settings",
      status: 404,
    },
    404
  )

// The backend's answers for a bad or taken slash command name (DITTO-3532).
const commandNameInvalid = () =>
  reply(
    {
      message:
        "Command names are 1-32 characters: lowercase letters, numbers, - or _, with no spaces.",
      code: "discord_command_name_invalid",
      action: "fix_input",
      status: 400,
    },
    400
  )
// A demo bot's own command, so the "never replaced" refusal can be seen.
const SIMULATOR_BOT_OWN_COMMANDS = new Set(["roll"])
const commandNameTaken = () =>
  reply(
    {
      message:
        "Your bot already has its own command with that name, and Ditto won't replace it. Choose a different name.",
      code: "discord_command_name_taken",
      action: "fix_input",
      status: 409,
    },
    409
  )

interface SimulatorPersonalPR {
  id: number
  threadId: string
  owner: string
  repo: string
  number: number
  title: string
  body: string
  state: "open" | "closed" | "merged"
  draft: boolean
  author: { login: string; avatarUrl?: string }
  baseRef: string
  headRef: string
  headSha: string
  additions: number
  deletions: number
  changedFiles: number
  commits: number
  comments: number
  reviewComments: number
  labels: Array<{ name: string; color?: string }>
  updatedAt: string
  mergedAt?: string
  kind: "review-requested" | "authored"
  initialConversation?: "active" | "archived"
}

const SIMULATOR_PERSONAL_PRS: SimulatorPersonalPR[] = [
  {
    id: 4412,
    threadId: "sim-pr-omniaura-ditto-app-4412",
    owner: "omniaura",
    repo: "ditto-app",
    number: 4412,
    title: "Keep PR review threads framed inside Code mode with live metadata",
    body: "Rebuilds the personal GitHub PR review flow end to end:\n- Adds a live PR context header bar (status, branch arrows, diffstat, head SHA, refresh, and GitHub link)\n- Keeps PR threads under the Code rail and lists active PR chats in the Code sidebar\n- Adds inline review comment support on the approval card",
    state: "open",
    draft: false,
    author: { login: "maya-rivera" },
    baseRef: "main",
    headRef: "feat/pr-review-chat",
    headSha: "8c3f9a12b4e7d0c5f6a1234567890abcdef12345",
    additions: 482,
    deletions: 94,
    changedFiles: 14,
    commits: 6,
    comments: 4,
    reviewComments: 7,
    labels: [
      { name: "code-mode", color: "0e8a16" },
      { name: "ux", color: "1d76db" },
    ],
    updatedAt: new Date(Date.now() - 25 * 60_000).toISOString(),
    kind: "review-requested",
    initialConversation: "active",
  },
  {
    id: 1908,
    threadId: "sim-pr-omniaura-backend-1908",
    owner: "omniaura",
    repo: "backend",
    number: 1908,
    title:
      "Enforce head-SHA revalidation before posting inline GitHub review comments",
    body: "Validates path safety, line bounds, side enum, and UTF-8 byte limits before preparing a personal GitHub review proposal. Revalidates account binding and head SHA before writing.",
    state: "open",
    draft: true,
    author: { login: "sam-chen" },
    baseRef: "main",
    headRef: "fix/pr-inline-review-bounds",
    headSha: "f41d2e89c0ab34567890fedcba0987654321abcd",
    additions: 215,
    deletions: 18,
    changedFiles: 5,
    commits: 3,
    comments: 2,
    reviewComments: 1,
    labels: [{ name: "security", color: "b60205" }],
    updatedAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
    kind: "review-requested",
  },
  {
    id: 4399,
    threadId: "sim-pr-omniaura-ditto-app-4399",
    owner: "omniaura",
    repo: "ditto-app",
    number: 4399,
    title: "Preserve composer drafts across service-worker reloads",
    body: "Persists in-progress draft text keyed by thread ID so an unconsented app refresh never wipes a half-written message.",
    state: "open",
    draft: false,
    author: { login: "ditto-assistant" },
    baseRef: "main",
    headRef: "feat/durable-composer-drafts",
    headSha: "3a9b1c2d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b",
    additions: 134,
    deletions: 41,
    changedFiles: 4,
    commits: 2,
    comments: 1,
    reviewComments: 0,
    labels: [{ name: "reliability", color: "5319e7" }],
    updatedAt: new Date(Date.now() - 5 * 3600_000).toISOString(),
    kind: "authored",
  },
  {
    id: 1882,
    threadId: "sim-pr-omniaura-backend-1882",
    owner: "omniaura",
    repo: "backend",
    number: 1882,
    title: "Stream tool approval resolution events over WebSocket v2",
    body: "Broadcasts tool approval state transitions immediately so multi-tab sessions stay in sync.",
    state: "merged",
    draft: false,
    author: { login: "jared-k" },
    baseRef: "main",
    headRef: "feat/ws-approval-events",
    headSha: "99aabbccddeeff00112233445566778899aabbcc",
    additions: 168,
    deletions: 29,
    changedFiles: 6,
    commits: 4,
    comments: 5,
    reviewComments: 3,
    labels: [{ name: "backend", color: "0052cc" }],
    updatedAt: new Date(Date.now() - 2 * 86400_000).toISOString(),
    mergedAt: new Date(Date.now() - 2 * 86400_000).toISOString(),
    kind: "review-requested",
    initialConversation: "active",
  },
  {
    id: 1850,
    threadId: "sim-pr-omniaura-infra-1850",
    owner: "omniaura",
    repo: "infra",
    number: 1850,
    title: "Retire legacy staging-12 preview DNS records",
    body: "Cleans up unused Cloudflare records after preview-1 migration.",
    state: "closed",
    draft: false,
    author: { login: "ditto-assistant" },
    baseRef: "main",
    headRef: "chore/retire-staging-12",
    headSha: "11223344556677889900aabbccddeeff00112233",
    additions: 4,
    deletions: 62,
    changedFiles: 2,
    commits: 1,
    comments: 0,
    reviewComments: 0,
    labels: [{ name: "infra", color: "fbca04" }],
    updatedAt: new Date(Date.now() - 6 * 86400_000).toISOString(),
    kind: "authored",
    initialConversation: "archived",
  },
]

const openedSimulatorPRThreads = new Map<string, SimulatorPersonalPR>()

const SIMULATOR_PR_REPO_IDS: Record<string, number> = {
  "omniaura/ditto-app": 101,
  "omniaura/backend": 102,
  "omniaura/infra": 103,
  "omniaura/brand-kit": 104,
  "mayarivera/dotfiles": 105,
}

function simulatorRepositoryId(owner: string, repo: string): number {
  const fullName = `${owner}/${repo}`
  const known = SIMULATOR_PR_REPO_IDS[fullName]
  if (known !== undefined) return known
  let hash = 200
  for (let i = 0; i < fullName.length; i += 1) {
    hash = (hash * 31 + fullName.charCodeAt(i)) % 900_000
  }
  return 1000 + Math.abs(hash)
}

function ensureSimulatorPRSession(
  pr: SimulatorPersonalPR,
  threadId = pr.threadId,
  initialStatus: "active" | "archived" = "active",
  restoreIfArchived = false
) {
  openedSimulatorPRThreads.set(threadId, pr)
  const existing = simulatorSessions.find((s) => s.id === threadId)
  if (existing) {
    if (restoreIfArchived && existing.status === "archived") {
      existing.status = "active"
    }
    return existing
  }
  const now = pr.updatedAt
  const session = {
    id: threadId,
    type: "chat" as const,
    title: `Pull request #${pr.number}`,
    status: initialStatus,
    pinned: false,
    metadata: { personalPR: true },
    agentId: threadId,
    threadKind: "main" as const,
    createdAt: now,
    updatedAt: now,
  }
  simulatorSessions.unshift(session)
  if (!simulatorConversationsBySession.has(threadId)) {
    simulatorConversationsBySession.set(threadId, [])
  }
  return session
}

function seedDefaultPRConversations() {
  for (const pr of SIMULATOR_PERSONAL_PRS) {
    if (pr.initialConversation && !openedSimulatorPRThreads.has(pr.threadId)) {
      ensureSimulatorPRSession(pr, pr.threadId, pr.initialConversation)
    }
  }
}

function toSimulatorPRListItem(pr: SimulatorPersonalPR) {
  return {
    id: pr.id,
    number: pr.number,
    title: pr.title,
    repository: `${pr.owner}/${pr.repo}`,
    url: `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}`,
    updatedAt: pr.updatedAt,
    draft: pr.draft,
    author: pr.author,
    comments: pr.comments,
    labels: pr.labels,
  }
}

function toSimulatorPRDetail(pr: SimulatorPersonalPR) {
  return {
    repository: `${pr.owner}/${pr.repo}`,
    repositoryId: simulatorRepositoryId(pr.owner, pr.repo),
    number: pr.number,
    title: pr.title,
    body: pr.body,
    url: `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}`,
    state: pr.state === "merged" ? "closed" : pr.state,
    draft: pr.draft,
    author: pr.author,
    baseRef: pr.baseRef,
    baseSha: "0000000000000000000000000000000000000000",
    headRef: pr.headRef,
    headSha: pr.headSha,
    additions: pr.additions,
    deletions: pr.deletions,
    changedFiles: pr.changedFiles,
    commits: pr.commits,
    comments: pr.comments,
    reviewComments: pr.reviewComments,
    labels: pr.labels,
    updatedAt: pr.updatedAt,
    ...(pr.mergedAt ? { mergedAt: pr.mergedAt } : {}),
  }
}

function simulatorPRThreadId(
  owner: string,
  repo: string,
  num: number,
  isNew = false
): string {
  return `sim-pr-${owner.length}-${owner}-${repo}-${num}${isNew ? "-new" : ""}`
}

function parseSimulatorPRNumber(raw: string): number | null {
  if (!/^[1-9]\d*$/.test(raw)) return null
  const num = Number.parseInt(raw, 10)
  return Number.isSafeInteger(num) && num > 0 ? num : null
}

function findSimulatorPR(owner: string, repo: string, num: number) {
  return SIMULATOR_PERSONAL_PRS.find(
    (pr) => pr.owner === owner && pr.repo === repo && pr.number === num
  )
}

function simulatorPRActor() {
  const conn = getSimulatorGitHubStatus().connection
  return {
    id: conn?.githubUserId ?? 1,
    login: conn?.githubLogin ?? "ditto-assistant",
  }
}

export const appConnectionRoutes: SimulatorRoute[] = [
  // --- GitHub ---------------------------------------------------------------
  route("GET", "/api/v2/users/:userId/github/auth-url", () => {
    const { state, code } = issueOAuthRequest("github")
    scheduleOAuthReturn(() => {
      if (typeof BroadcastChannel === "undefined") return
      const channel = new BroadcastChannel(GITHUB_CALLBACK_CHANNEL_NAME)
      channel.postMessage(
        createGitHubCallbackMessage(`?code=${code}&state=${state}`)
      )
      channel.close()
    })
    return { url: SIMULATOR_OAUTH_POPUP_URL, state }
  }),
  route("POST", "/api/v2/users/:userId/github/callback", ({ body }) => {
    if (!hasCode(body)) return missingCode()
    setSimulatorGitHubConnected(true)
    return getSimulatorGitHubStatus().connection
  }),
  route("DELETE", "/api/v2/users/:userId/github", () => {
    setSimulatorGitHubConnected(false)
    return noContent()
  }),
  // Code mode's install check. The client short-circuits it in simulator
  // builds; this answers the same state for anything that asks over HTTP,
  // with the backend's 409 when no GitHub account is connected.
  route("GET", "/api/v2/users/:userId/github/installation", () => {
    const installation = getSimulatorDittoCodeInstallation()
    return installation ?? failure(409, "Connect GitHub first")
  }),
  route("GET", "/api/v2/users/:userId/github/pull-requests", ({ query }) => {
    const kind =
      query.get("kind") === "authored" ? "authored" : "review-requested"
    const items = SIMULATOR_PERSONAL_PRS.filter(
      (pr) => pr.state === "open" && pr.kind === kind
    ).map(toSimulatorPRListItem)
    return {
      items,
      totalCount: items.length,
      incomplete: false,
      hasMore: false,
    }
  }),
  route(
    "GET",
    "/api/v2/users/:userId/github/pull-request-conversations",
    ({ query }) => {
      seedDefaultPRConversations()
      const wantArchived =
        query.get("status") === "archived" || query.get("archived") === "true"
      const items = [...openedSimulatorPRThreads.entries()]
        .filter(([threadId]) => {
          const session = simulatorSessions.find((s) => s.id === threadId)
          if (!session) return false
          return wantArchived
            ? session.status === "archived"
            : session.status !== "archived"
        })
        .map(([threadId, pr]) => ({
          threadId,
          repository: `${pr.owner}/${pr.repo}`,
          repositoryId: simulatorRepositoryId(pr.owner, pr.repo),
          number: pr.number,
          title: pr.title,
          url: `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}`,
          state: pr.state === "merged" ? "closed" : pr.state,
          mergedAt: pr.mergedAt ?? null,
          draft: pr.draft,
          author: pr.author,
          baseRef: pr.baseRef,
          headRef: pr.headRef,
          headSha: pr.headSha,
          additions: pr.additions,
          deletions: pr.deletions,
          changedFiles: pr.changedFiles,
          labels: pr.labels,
          updatedAt: pr.updatedAt,
        }))
      return {
        items,
        unavailable: 0,
        hasMore: false,
      }
    }
  ),
  route(
    "GET",
    "/api/v2/users/:userId/github/pull-request-conversations/:threadId",
    ({ params }) => {
      seedDefaultPRConversations()
      const pr = openedSimulatorPRThreads.get(params.threadId)
      if (!pr) return failure(404, "Pull request conversation not found")
      return {
        threadId: params.threadId,
        actor: simulatorPRActor(),
        pullRequest: toSimulatorPRDetail(pr),
      }
    }
  ),
  route(
    "POST",
    "/api/v2/users/:userId/github/repos/:owner/:repo/pulls/:number/conversation",
    ({ params }) => {
      const prNum = parseSimulatorPRNumber(params.number)
      if (prNum === null) return failure(400, "Invalid pull request number")
      const matched = findSimulatorPR(params.owner, params.repo, prNum)
      const pr: SimulatorPersonalPR = matched ?? {
        id: prNum,
        threadId: simulatorPRThreadId(params.owner, params.repo, prNum),
        owner: params.owner,
        repo: params.repo,
        number: prNum,
        title: `Pull request #${params.number}`,
        body: "",
        state: "open",
        draft: false,
        author: { login: "ditto-assistant" },
        baseRef: "main",
        headRef: `pr-${params.number}`,
        headSha: "1234567890abcdef1234567890abcdef12345678",
        additions: 12,
        deletions: 4,
        changedFiles: 2,
        commits: 1,
        comments: 0,
        reviewComments: 0,
        labels: [],
        updatedAt: new Date().toISOString(),
        kind: "review-requested",
      }
      ensureSimulatorPRSession(pr, pr.threadId, "active", true)
      return {
        threadId: pr.threadId,
        actor: simulatorPRActor(),
        pullRequest: toSimulatorPRDetail(pr),
      }
    }
  ),
  route(
    "POST",
    "/api/v2/users/:userId/github/repos/:owner/:repo/pulls/:number/conversation/start-new",
    ({ params }) => {
      const prNum = parseSimulatorPRNumber(params.number)
      if (prNum === null) return failure(400, "Invalid pull request number")
      const matched = findSimulatorPR(params.owner, params.repo, prNum)
      const threadId = simulatorPRThreadId(
        params.owner,
        params.repo,
        prNum,
        true
      )
      const pr: SimulatorPersonalPR = matched
        ? { ...matched, threadId }
        : {
            id: prNum,
            threadId,
            owner: params.owner,
            repo: params.repo,
            number: prNum,
            title: `Pull request #${params.number}`,
            body: "",
            state: "open",
            draft: false,
            author: { login: "ditto-assistant" },
            baseRef: "main",
            headRef: `pr-${params.number}`,
            headSha: "1234567890abcdef1234567890abcdef12345678",
            additions: 12,
            deletions: 4,
            changedFiles: 2,
            commits: 1,
            comments: 0,
            reviewComments: 0,
            labels: [],
            updatedAt: new Date().toISOString(),
            kind: "review-requested",
          }
      ensureSimulatorPRSession(pr, threadId, "active")
      return {
        threadId,
        actor: simulatorPRActor(),
        pullRequest: toSimulatorPRDetail(pr),
      }
    }
  ),

  // --- Slack bot install ------------------------------------------------------
  route("GET", "/api/v2/users/:userId/slack/auth-url", () => {
    const { state, code } = issueOAuthRequest("slack")
    postCallbackToWindow({
      type: SLACK_OAUTH_CALLBACK_MESSAGE_TYPE,
      code,
      state,
      error: null,
    })
    return { url: SIMULATOR_OAUTH_POPUP_URL, state }
  }),
  route("POST", "/api/v2/users/:userId/slack/callback", ({ body }) => {
    if (!hasCode(body)) return missingCode()
    return addSimulatorSlackInstall({
      id: "sim-slack-install-northstar",
      provider: "slack",
      teamId: "T0NORTHSTAR",
      teamName: "Northstar Labs",
      status: "active",
      defaultKgId: "",
      settings: { responseMode: "mention", memorySavesEnabled: true },
      createdAt: CONNECTED_AT,
    })
  }),

  // --- Discord bot install ----------------------------------------------------
  route("GET", "/api/v2/users/:userId/discord/auth-url", () => {
    const { state, code } = issueOAuthRequest("discord")
    postCallbackToWindow({
      type: DISCORD_OAUTH_CALLBACK_MESSAGE_TYPE,
      code,
      state,
      error: null,
    })
    return { url: SIMULATOR_OAUTH_POPUP_URL, state }
  }),
  route("POST", "/api/v2/users/:userId/discord/callback", ({ body }) => {
    if (!hasCode(body)) return missingCode()
    return addSimulatorDiscordInstall({
      id: "sim-discord-install-northstar",
      provider: "discord",
      teamId: "1184420000000000001",
      teamName: "Northstar Design Crit",
      status: "active",
      createdAt: CONNECTED_AT,
    })
  }),

  // --- Discord: bring your own bot -------------------------------------------
  // The bot is in no server until the person has opened its invite, so the
  // first look finds none and "Check again" finds the server they added.
  route("GET", "/api/v2/users/:userId/discord/byob/guilds", ({ query }) => {
    const bot = simulatorDiscordBot(
      query.get("scope") ?? "",
      query.get("secret") ?? ""
    )
    if (!bot) return byobSecretMissing()
    const appId = bot.providerAccount?.id ?? ""
    if (!appId) return byobSecretMissing()
    // The bot behind a name can be replaced; key by the bot, not the name.
    const key = `${bot.scope}\u0000${bot.name}\u0000${appId}\u0000${bot.createdAt}`
    const looks = (byobGuildLooks.get(key) ?? 0) + 1
    byobGuildLooks.set(key, looks)
    const label = bot.providerAccount?.label ?? bot.name
    return {
      bot: label,
      inviteUrl: `https://discord.com/oauth2/authorize?client_id=${appId}&permissions=274878286848&scope=bot+applications.commands`,
      commandName: simulatorDiscordCommand(appId) ?? DEFAULT_DISCORD_COMMAND,
      suggestedCommandName: suggestDiscordCommandName(label),
      guilds: looks > 1 ? [BYOB_GUILD] : [],
    }
  }),
  route("POST", "/api/v2/users/:userId/discord/byob/installs", ({ body }) => {
    const b = parseSimulatorBody(body)
    // Validated first, as the backend does, before the bot is looked at.
    // Omitted, null or "" is no choice.
    let chosen: string | undefined
    if (
      b.commandName !== undefined &&
      b.commandName !== null &&
      b.commandName !== ""
    ) {
      const check = checkDiscordCommandName(
        typeof b.commandName === "string" ? b.commandName : ""
      )
      if (!check.ok) return commandNameInvalid()
      chosen = check.name
    }
    const bot = simulatorDiscordBot(
      typeof b.scope === "string" ? b.scope : "",
      typeof b.secret === "string" ? b.secret : ""
    )
    if (!bot || !bot.providerAccount?.id) return byobSecretMissing()
    if (b.guildId !== BYOB_GUILD.id)
      return reply(
        {
          message:
            "Your bot isn't in that server yet. Invite it with its invite link, then try again.",
          code: "discord_byob_not_in_server",
          action: "fix_input",
          status: 404,
        },
        404
      )
    const appId = bot.providerAccount.id
    // No choice keeps the bot's current command (/ditto when new).
    const command =
      chosen ?? simulatorDiscordCommand(appId) ?? DEFAULT_DISCORD_COMMAND
    if (SIMULATOR_BOT_OWN_COMMANDS.has(command)) return commandNameTaken()
    const install = addSimulatorDiscordInstall({
      id: "sim-discord-install-own-bot",
      provider: "discord",
      teamId: BYOB_GUILD.id,
      teamName: BYOB_GUILD.name,
      status: "active",
      createdAt: CONNECTED_AT,
      botIdentity: "byob",
      botApplicationId: appId,
      ...(b.author
        ? { settings: { discordAuthor: DiscordAuthorSchema.parse(b.author) } }
        : {}),
      commandName: command,
    })
    setSimulatorDiscordCommand(appId, command)
    return findSimulatorDiscordInstall(install.id) ?? install
  }),
  // Rename a connected own bot's command; every server of that bot follows.
  route(
    "PUT",
    "/api/v2/users/:userId/discord/installs/:installId/command",
    ({ params, body }) => {
      const b = parseSimulatorBody(body)
      const check = checkDiscordCommandName(
        typeof b.commandName === "string" ? b.commandName : ""
      )
      if (!check.ok) return commandNameInvalid()
      const install = findSimulatorDiscordInstall(params.installId ?? "")
      if (!install)
        return reply(
          {
            message:
              "That Discord server isn't connected to your account anymore. Reload and try again.",
            code: "discord_install_not_found",
            status: 404,
          },
          404
        )
      if (install.botIdentity !== "byob" || !install.botApplicationId)
        return reply(
          {
            message:
              "Only a server connected through your own bot can change its command. The Ditto bot always uses /ditto.",
            code: "discord_command_not_own_bot",
            action: "fix_input",
            status: 400,
          },
          400
        )
      if (SIMULATOR_BOT_OWN_COMMANDS.has(check.name)) return commandNameTaken()
      setSimulatorDiscordCommand(install.botApplicationId, check.name)
      return findSimulatorDiscordInstall(install.id) ?? install
    }
  ),

  // --- Google accounts --------------------------------------------------------
  route("GET", "/api/v4/users/:userId/google/auth-url", () => {
    const { state, code } = issueOAuthRequest("google")
    postCallbackToWindow({
      type: GOOGLE_OAUTH_CALLBACK_MESSAGE_TYPE,
      code,
      state,
      error: null,
    })
    return { url: SIMULATOR_OAUTH_POPUP_URL }
  }),
  route("POST", "/api/v4/users/:userId/google/callback", ({ body }) => {
    if (!hasCode(body)) return missingCode()
    linkSimulatorGoogleAccount({
      id: "sim-google-northstar",
      email: "maya@northstar.example",
      givenName: "Maya",
      familyName: "Rivera",
      nickname: "Northstar",
      connectedAt: CONNECTED_AT,
    })
    return { success: true, status: getSimulatorGoogleStatus() }
  }),
  route(
    "PATCH",
    "/api/v4/users/:userId/google/accounts/:accountId",
    ({ params, body }) => {
      const nickname = typeof body.nickname === "string" ? body.nickname : ""
      const account = renameSimulatorGoogleAccount(
        params.accountId,
        nickname.trim()
      )
      return account ?? failure(404, "Google account not found")
    }
  ),
  route(
    "DELETE",
    "/api/v4/users/:userId/google/accounts/:accountId",
    ({ params }) =>
      removeSimulatorGoogleAccount(params.accountId)
        ? { success: true }
        : failure(404, "Google account not found")
  ),

  // --- Composio ---------------------------------------------------------------
  route(
    "POST",
    "/api/v2/users/:userId/composio/apps/:slug/connections/:connectionId/check",
    () => failure(404, "The app or connection was not found.")
  ),
  route(
    "PATCH",
    "/api/v2/users/:userId/composio/apps/:slug/connections/:connectionId",
    ({ params, body }) => {
      const alias = typeof body.alias === "string" ? body.alias.trim() : ""
      if (!alias) return failure(400, "Give the account a name")
      setSimulatorComposioAlias(params.connectionId, alias)
      return { success: true }
    }
  ),
  route(
    "PUT",
    "/api/v2/users/:userId/composio/apps/:slug/connections/:connectionId/default",
    ({ params }) =>
      setSimulatorComposioDefault(params.slug, params.connectionId)
        ? { success: true }
        : failure(404, "The app or connection was not found.")
  ),

  // --- Bittensor Subnet Discord Gateway ---------------------------------------
  ...buildSimulatorBittensorDiscordRoutes(),
]

function buildSimulatorBittensorDiscordRoutes(): SimulatorRoute[] {
  interface SimBittensorConn {
    id: string
    netuid: number
    status: string
    challengeId: string
    challengeRemark: string
    challengeExpiresAt: string | null
    agentId: string
    kgId: string
    mentionRoleName: string
    mentionRoleId: string
    onlyWhenMentioned: boolean
    ignoreSelf: boolean
    ignoreBots: boolean
    includeThreads: boolean
    debounceMs: number
    instructions: string
    channelId: string
    channelName: string
    subnetName: string
    polls: number
  }
  const simConns = new Map<string, SimBittensorConn>()

  const makeCommands = (netuid: number, remark: string) => ({
    netuid,
    remark,
    ownerColdkeyBtcli: `btcli tx remark --remark "${remark}" -w <wallet_name> --network finney`,
    ownerProxyNote:
      "ProxyType::Owner excludes System.remark — use SubtensorModule.subnet_owner_remark(netuid, remark) via your Owner proxy.",
    ownerProxyPython: `inner_call = subtensor.substrate.compose_call(call_module="SubtensorModule", call_function="subnet_owner_remark", call_params={"netuid": ${netuid}, "remark": "${remark}"})`,
    ownerProxyBtcli: `btcli tx remark --remark "${remark}" -w <proxy_wallet_name> --proxy-for <owner_coldkey_ss58> --network finney`,
    hardwareLedgerBtcli: `btcli tx remark --remark "${remark}" -w <wallet_name> --ledger --network finney`,
    hardwareExtensionBtcli: `btcli tx remark --remark "${remark}" -w <wallet_name> --signer extension --network finney`,
    pythonSdkDirect: `call = subtensor.substrate.compose_call(call_module="SubtensorModule", call_function="subnet_owner_remark", call_params={"netuid": ${netuid}, "remark": "${remark}"})`,
  })

  const serialize = (c: SimBittensorConn) => ({
    id: c.id,
    netuid: c.netuid,
    status: c.status,
    challengeId: c.challengeId,
    challengeRemark: c.challengeRemark,
    challengeExpiresAt: c.challengeExpiresAt,
    signingCommands: c.challengeRemark
      ? makeCommands(c.netuid, c.challengeRemark)
      : null,
    agentId: c.agentId,
    kgId: c.kgId,
    mentionRoleName: c.mentionRoleName,
    mentionRoleId: c.mentionRoleId,
    onlyWhenMentioned: c.onlyWhenMentioned,
    ignoreSelf: c.ignoreSelf,
    ignoreBots: c.ignoreBots,
    includeThreads: c.includeThreads,
    debounceMs: c.debounceMs,
    instructions: c.instructions,
    channelId: c.channelId,
    channelName: c.channelName,
    subnetName: c.subnetName,
    webhookHealth:
      c.status === "active"
        ? {
            mention_role_id: c.mentionRoleId,
            mention_role_name: c.mentionRoleName,
            total_delivered: 4,
            total_failed: 0,
            consecutive_failures: 0,
            last_delivery_at: CONNECTED_AT,
          }
        : null,
  })

  return [
    route("GET", "/api/v5/users/:userId/bittensor-discord/connections", () => ({
      connections: Array.from(simConns.values()).map(serialize),
    })),
    route(
      "POST",
      "/api/v5/users/:userId/bittensor-discord/challenges",
      ({ body }) => {
        const netuid = Number(body.netuid ?? 118)
        const id = `sim-bt-sn-${netuid}`
        const remark = `discord-gateway:register:${netuid}:simnonce123`
        const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString()
        const conn: SimBittensorConn = {
          id,
          netuid,
          status: "pending_challenge",
          challengeId: `sim-ch-${netuid}`,
          challengeRemark: remark,
          challengeExpiresAt: expiresAt,
          agentId: typeof body.agentId === "string" ? body.agentId : "main",
          kgId: typeof body.kgId === "string" ? body.kgId : "",
          mentionRoleName:
            typeof body.mentionRoleName === "string" && body.mentionRoleName
              ? body.mentionRoleName
              : `SN${netuid} Agent`,
          mentionRoleId: "",
          onlyWhenMentioned: Boolean(body.onlyWhenMentioned),
          ignoreSelf: body.ignoreSelf !== false,
          ignoreBots: body.ignoreBots !== false,
          includeThreads: body.includeThreads !== false,
          debounceMs: Number(body.debounceMs ?? 1500),
          instructions:
            typeof body.instructions === "string" ? body.instructions : "",
          channelId: "",
          channelName: "",
          subnetName: "",
          polls: 0,
        }
        simConns.set(id, conn)
        return {
          connection: serialize(conn),
          challengeId: conn.challengeId,
          netuid,
          remark,
          expiresAt,
          ttlSeconds: 900,
          signingCommands: makeCommands(netuid, remark),
        }
      }
    ),
    route(
      "POST",
      "/api/v5/users/:userId/bittensor-discord/connections/:connectionId/confirm",
      ({ params }) => {
        const conn = simConns.get(params.connectionId)
        if (!conn) return failure(404, "Connection not found")
        conn.polls += 1
        if (conn.polls < 2 && conn.status !== "active") {
          return {
            status: "pending",
            connection: serialize(conn),
            webhookSynced: false,
          }
        }
        conn.status = "active"
        conn.challengeId = ""
        conn.challengeRemark = ""
        conn.challengeExpiresAt = null
        conn.channelId = `118000000000000${conn.netuid}`
        conn.channelName = String(conn.netuid)
        conn.subnetName = `Subnet ${conn.netuid}`
        conn.mentionRoleId = `role-sn-${conn.netuid}`
        return {
          status: "confirmed",
          connection: serialize(conn),
          webhookSynced: true,
          webhookTest: {
            ok: true,
            status_code: 200,
            latency_ms: 31,
            event_id: "sim-evt-ping",
          },
        }
      }
    ),
    route(
      "PATCH",
      "/api/v5/users/:userId/bittensor-discord/connections/:connectionId",
      ({ params, body }) => {
        const conn = simConns.get(params.connectionId)
        if (!conn) return failure(404, "Connection not found")
        if (typeof body.agentId === "string") conn.agentId = body.agentId
        if (typeof body.kgId === "string") conn.kgId = body.kgId
        if (typeof body.mentionRoleName === "string")
          conn.mentionRoleName = body.mentionRoleName
        if (typeof body.onlyWhenMentioned === "boolean")
          conn.onlyWhenMentioned = body.onlyWhenMentioned
        if (typeof body.ignoreSelf === "boolean")
          conn.ignoreSelf = body.ignoreSelf
        if (typeof body.ignoreBots === "boolean")
          conn.ignoreBots = body.ignoreBots
        if (typeof body.includeThreads === "boolean")
          conn.includeThreads = body.includeThreads
        if (typeof body.debounceMs === "number")
          conn.debounceMs = body.debounceMs
        if (typeof body.instructions === "string")
          conn.instructions = body.instructions
        return { connection: serialize(conn) }
      }
    ),
    route(
      "POST",
      "/api/v5/users/:userId/bittensor-discord/connections/:connectionId/test",
      ({ params }) => {
        const conn = simConns.get(params.connectionId)
        if (!conn) return failure(404, "Connection not found")
        return {
          test: {
            ok: true,
            status_code: 200,
            latency_ms: 28,
            event_id: "sim-evt-test",
          },
          connection: serialize(conn),
        }
      }
    ),
    route(
      "DELETE",
      "/api/v5/users/:userId/bittensor-discord/connections/:connectionId",
      ({ params }) => {
        const existed = simConns.delete(params.connectionId)
        if (!existed) return failure(404, "Connection not found")
        return {
          disconnected: true,
          webhookDeleted: true,
          tokenRevoked: true,
        }
      }
    ),
  ]
}
