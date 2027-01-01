/** What the launcher lists for its current state. Pure, so it is testable. */
import {
  LAUNCHER_SHORTCUTS,
  type LauncherAgent,
  type LauncherApp,
  type LauncherChat,
  type LauncherChatApp,
  type LauncherChats,
  type LauncherCommand,
  type LauncherProfile,
  type LauncherResult,
  type LauncherSettings,
  type LauncherUsage,
  type MusicCommand,
  type NowPlaying,
  type ShellCommand,
  type ShellRun,
  type SpotlightConflict,
} from "./model"
import {
  chatProblem,
  type Destination,
  destinationGroup,
  namedChats,
  pickerGroups,
} from "./chats"
import {
  frequentApps,
  habit,
  isAtHand,
  matchScore,
  NAMED_SCORE,
  normalizeQuery,
  orderAgents,
  promptAgents,
  rankAgents,
  rankApps,
  readsAsPrompt,
  runKey,
} from "./rank"
import {
  acceleratorLabel,
  agentsIn,
  EVERYWHERE,
  type ScopeColor,
  type ScopeKind,
  type ShownScope,
} from "./scopes"
import { calculate } from "./calculate"
import { musicHits, nowPlayingRow } from "./music"
import {
  commandMatch,
  isDue,
  isSignIn,
  rhythmText,
  typedCommand,
} from "./commands"
import {
  chatAppId,
  openChatGroup,
  openChatHits,
  type OpenChats,
  openChatTab,
  type OpenChatTarget,
} from "./openChatView"
import {
  linkGroup,
  parseLink,
  profileGroups,
  profileHits,
  profilesOf,
  profilesTab,
  type ProfileStep,
} from "./profiles"
import {
  playGroup,
  playlistGroups,
  playlistHits,
  type PlaylistList,
  playlistsTab,
  type PlaylistStep,
} from "./playlists"

/** A list to choose from that opened over the search. */
export type ListStep = ProfileStep | PlaylistStep

export type RowAction =
  | { type: "open-app"; id: string }
  | { type: "run"; line: string; terminal: boolean }
  /** Typed after "!", so it runs where its output shows. */
  | { type: "run-typed"; line: string }
  /** Puts a command in the field, to change it before it runs. */
  | { type: "edit-command"; line: string }
  | { type: "open-profile"; id: string; url: string | null }
  | { type: "pick-profile"; appId: string }
  | { type: "name-profile"; id: string; nickname: string }
  | { type: "copy"; text: string }
  | { type: "music"; command: MusicCommand }
  /** Searches for it in the app and plays the best match. */
  | { type: "play-song"; appId: string; song: string }
  | { type: "play-playlist"; appId: string; name: string; nth: number }
  | { type: "pick-playlist"; appId: string }
  | { type: "open-agent"; id: string }
  | { type: "ask"; agentId: string | null }
  | { type: "pick-app"; app: LauncherChatApp }
  | { type: "pick-chat"; chat: LauncherChat }
  /** Found by name in the main search: the message comes next. */
  | { type: "write-chat"; chat: LauncherChat }
  | { type: "send-chat"; chat: LauncherChat }
  /** `target` is a chat of that app, when it was found by name. */
  | { type: "write-open-chat"; app: LauncherApp; target?: OpenChatTarget }
  /** From the picker, with the message already written. */
  | { type: "pick-open-chat"; app: LauncherApp; target?: OpenChatTarget }
  | { type: "send-open-chat"; app: LauncherApp; target: OpenChatTarget }
  | { type: "open-result"; kind: LauncherResult["kind"]; id: string }
  /** `agentId` is where, when that is not what is open in Ditto. */
  | { type: "command"; command: LauncherCommand; agentId?: string }
  | { type: "scope"; id: string }
  | { type: "settings" }
  | { type: "shortcut"; accelerator: string | null }
  | { type: "keyboard-settings" }

export type RowIcon =
  | { type: "app"; id: string }
  | { type: "face"; src: string }
  | { type: "dot"; color: ScopeColor | null }
  | { type: "cover"; src: string }
  | {
      type: "glyph"
      name:
        | "chat"
        | "mail"
        | "file"
        | "live"
        | "settings"
        | "keyboard"
        | "ask"
        | "check"
        | "sum"
        | "terminal"
        | "play"
        | "pause"
        | Exclude<MusicCommand, "toggle">
    }

export interface Row {
  /** Stable across redraws, so late results never move the selection. */
  key: string
  title: string
  detail: string
  icon: RowIcon
  /** What kind of thing it is, on the right. */
  kind: string
  badge?: { text: string; urgent: boolean }
  action: RowAction
  /** Where Tab and Right arrow go from this row, instead of sending to a chat. */
  tab?: { label: string; action: RowAction }
  /** This row is what plays, and shows buttons for it. */
  music?: NowPlaying
}

export interface Group {
  label: string
  rows: Row[]
}

export interface ViewInput {
  text: string
  /** Set when the person chose to write to an agent (Right arrow). */
  asking: boolean
  /** The settings page is showing. */
  settingsOpen: boolean
  files: readonly { name: string; size: number; type: string }[]
  /** Where the bar looks. Null is everywhere. */
  scope: ShownScope | null
  /** Choosing where, among these. */
  scoping: boolean
  scopes: readonly ShownScope[]
  /** Set once Tab turned this into a message to a chat. */
  to: Destination | null
  chats: LauncherChats
  /** What the app being written in lists, once it was read. */
  openChats: OpenChats | null
  /** What each app listed last, to find a chat or project by name. */
  openLists: readonly OpenChats[]
  apps: readonly LauncherApp[]
  profiles: readonly LauncherProfile[]
  /** What each music app listed last. */
  playlists: readonly PlaylistList[]
  /** Set while choosing or naming a browser profile, or choosing a playlist. */
  listStep: ListStep | null
  agents: readonly LauncherAgent[]
  /** A signed-in Ditto window is telling the bar about its agents. */
  connected: boolean
  results: readonly LauncherResult[]
  usage: LauncherUsage
  settings: LauncherSettings
  shortcutActive: boolean
  spotlight: SpotlightConflict
  commands: readonly ShellCommand[]
  runs: Readonly<Record<string, ShellRun>>
  music: NowPlaying | null
  now: number
}

export interface View {
  mode:
    | "search"
    | "prompt"
    | "settings"
    | "pick"
    | "chat"
    | "profiles"
    | "playlists"
    | "scopes"
    | "terminal"
  groups: Group[]
}

const MATCHES = 8
/** So a program with many commands leaves room for everything else. */
const COMMAND_MATCHES = 4
const DUE_SHOWN = 2

const COMMANDS: {
  command: LauncherCommand
  title: string
  icon: RowIcon
}[] = [
  {
    command: "live",
    title: "Start Live Mode",
    icon: { type: "glyph", name: "live" },
  },
  {
    command: "new-chat",
    title: "New chat",
    icon: { type: "glyph", name: "chat" },
  },
  {
    command: "settings",
    title: "Ditto Settings",
    icon: { type: "glyph", name: "settings" },
  },
]

const count = (value: number) => (value > 99 ? "99+" : String(value))

function agentRow(agent: LauncherAgent, action: RowAction): Row {
  const badge = agent.needsYou
    ? {
        text:
          agent.needsYou > 1
            ? `Needs you · ${count(agent.needsYou)}`
            : "Needs you",
        urgent: true,
      }
    : agent.unread
      ? { text: count(agent.unread), urgent: false }
      : undefined
  return {
    key: `${action.type}:${agent.id}`,
    title: agent.name,
    detail: agent.detail,
    icon: agent.face
      ? { type: "face", src: agent.face }
      : { type: "glyph", name: "ask" },
    kind: agent.space || (action.type === "ask" ? "" : "Agent"),
    badge,
    action,
  }
}

function appRow(app: LauncherApp, profiles: readonly LauncherProfile[]): Row {
  const own = profilesOf(app.id, profiles).length
  return {
    key: `app:${app.id}`,
    title: app.name,
    detail: own ? `${own} profiles` : "",
    icon: { type: "app", id: app.id },
    kind: "App",
    action: { type: "open-app", id: app.id },
    tab: own ? profilesTab(app.id) : (playlistsTab(app) ?? openChatTab(app)),
  }
}

function shellRow(command: ShellCommand, input: ViewInput): Row {
  const { line, every, terminal } = command
  const run = input.runs[line]
  let detail = every === null ? "" : `Usually every ${rhythmText(every)}`
  if (run?.phase === "running")
    detail = isSignIn(line) ? "Waiting for you to sign in…" : "Running…"
  else if (run?.phase === "done") detail = "Done"
  else if (run) detail = ["Didn’t finish", run.said].filter(Boolean).join(": ")
  return {
    key: runKey(line),
    title: line,
    detail,
    icon: { type: "glyph", name: "terminal" },
    kind: "Command",
    action: { type: "run", line, terminal },
  }
}

/** Commands whose time has come. One in a chain isn't also listed alone. */
function dueCommands(input: ViewInput): ShellCommand[] {
  const due = input.commands.filter((command) => isDue(command, input.now))
  const chained = new Set(
    due.filter(({ parts }) => parts.length > 1).flatMap(({ parts }) => parts)
  )
  return due
    .filter(({ line }) => !chained.has(line) && !input.runs[line])
    .slice(0, DUE_SHOWN)
}

function rankCommands(
  input: ViewInput,
  query: string,
  limit = COMMAND_MATCHES
) {
  return input.commands
    .map((command) => {
      const match = commandMatch(query, command)
      return {
        match,
        score:
          match +
          habit(
            input.usage,
            runKey(command.line),
            query,
            input.now,
            command.used
          ) +
          (isDue(command, input.now) ? 120 : 0) +
          // Doing the whole errand comes just before doing half of it.
          (command.parts.length > 1 ? 30 : 0),
        row: shellRow(command, input),
      }
    })
    .filter(({ match }) => match > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

/** What was typed after "!", then commands run before that it could become. */
function terminalView(line: string, input: ViewInput): View {
  const query = normalizeQuery(line)
  const known = query
    ? rankCommands(input, query, MATCHES).map(({ row }) => row)
    : input.commands
        .slice(0, MATCHES)
        .map((command) => shellRow(command, input))
  const rows = known
    .filter(({ title }) => title !== line)
    .map(
      (row): Row => ({
        ...row,
        action: { type: "run-typed", line: row.title },
        tab: {
          label: "Edit",
          action: { type: "edit-command", line: row.title },
        },
      })
    )
  const typed: Row = {
    key: "typed-command",
    title: line,
    detail: "",
    icon: { type: "glyph", name: "terminal" },
    kind: "",
    action: { type: "run-typed", line },
    // As in a shell, Tab finishes what was started.
    tab: rows[0] && { ...rows[0].tab!, label: "Complete" },
  }
  const groups: Group[] = [
    { label: `Run in ${input.settings.terminal}`, rows: line ? [typed] : [] },
    { label: "Run before", rows },
  ]
  return { mode: "terminal", groups: groups.filter((g) => g.rows.length > 0) }
}

const commandRow = ({ command, title, icon }: (typeof COMMANDS)[number]) => ({
  key: `command:${command}`,
  title,
  detail: "",
  icon,
  kind: "Ditto",
  action: { type: "command", command } as const,
})

/** The first shortcut is chosen right here; everything after, in Ditto. */
function settingsRow(settings: LauncherSettings): Row {
  return settings.shortcut
    ? {
        key: "settings",
        title: "Launcher Settings",
        detail: "Shortcut and terminal commands",
        icon: { type: "glyph", name: "settings" },
        kind: "Ditto",
        action: { type: "command", command: "launcher-settings" },
      }
    : {
        key: "settings",
        title: "Set a launcher shortcut",
        detail: "Open this bar from any app",
        icon: { type: "glyph", name: "keyboard" },
        kind: "Ditto",
        action: { type: "settings" },
      }
}

const askGroup = (input: ViewInput): Group => {
  const agents = promptAgents(input.agents, input.usage, input.now)
  return {
    label: "Send to",
    rows: agents.length
      ? agents.map((agent) =>
          agentRow(agent, { type: "ask", agentId: agent.id })
        )
      : input.scope && !input.scope.main
        ? []
        : [
            {
              key: "ask:",
              title: "Ask Ditto",
              detail: "",
              icon: { type: "glyph", name: "ask" },
              kind: input.scope?.name ?? "",
              action: { type: "ask", agentId: input.scope?.main || null },
            },
          ],
  }
}

const resultGroup = (results: readonly LauncherResult[]): Group => ({
  label: "In Ditto",
  rows: results.map((result) => ({
    key: `${result.kind}:${result.id}`,
    title: result.title,
    detail: result.detail,
    icon: { type: "glyph", name: result.kind },
    kind: result.kind === "chat" ? "Chat" : "File",
    action: { type: "open-result", kind: result.kind, id: result.id },
  })),
})

function settingsView(input: ViewInput): View {
  const { shortcut } = input.settings
  const conflict =
    shortcut === "Command+Space" && input.spotlight === "command-space"
  const rows: Row[] = LAUNCHER_SHORTCUTS.map((option) => {
    const chosen = option.accelerator === shortcut
    return {
      key: `shortcut:${option.accelerator}`,
      title: option.label,
      detail: !chosen
        ? ""
        : !input.shortcutActive
          ? "Another app is using it"
          : conflict
            ? "Spotlight still opens instead"
            : "On",
      icon: { type: "glyph", name: chosen ? "check" : "keyboard" },
      kind: "",
      action: { type: "shortcut", accelerator: option.accelerator },
    }
  })
  if (shortcut)
    rows.push({
      key: "shortcut:",
      title: "Turn off",
      detail: "",
      icon: { type: "glyph", name: "keyboard" },
      kind: "",
      action: { type: "shortcut", accelerator: null },
    })
  const groups: Group[] = [{ label: "Open the launcher with", rows }]
  if (conflict)
    groups.unshift({
      label: "One more step",
      rows: [
        {
          key: "keyboard-settings",
          title: "Turn off Spotlight’s shortcut",
          detail: "Keyboard Shortcuts › Spotlight › Show Spotlight search",
          icon: { type: "glyph", name: "settings" },
          kind: "",
          action: { type: "keyboard-settings" },
        },
      ],
    })
  return { mode: "settings", groups }
}

/** Apps on this Mac that take a message in their own window. */
function withOpenApps(groups: Group[], input: ViewInput): Group[] {
  const query = normalizeQuery(input.text)
  // One that is connected to Ditto is there already.
  const connected = new Set(input.chats.apps.map(({ name }) => name))
  const apps = input.apps.filter(
    (app) => chatAppId(app) && !connected.has(app.name)
  )
  const hits = rankApps(apps, query, input.usage, input.now, 4)
  const found = query
    ? hits.map(({ item }) => item)
    : [...new Set([...frequentApps(apps, input.usage, input.now, 4), ...apps])]
  const chats: Group = {
    label: "Chats on this Mac",
    rows: openChatHits(query, input).map(({ row, app, target }) => ({
      ...row,
      action: { type: "pick-open-chat", app, target },
      tab: undefined,
    })),
  }
  if (chats.rows.length) groups = [chats, ...groups]
  if (!found.length) return groups
  const here: Group = {
    label: "Apps on this Mac",
    rows: found.slice(0, 4).map((app) => ({
      ...appRow(app, []),
      kind: "Choose a chat",
      action: { type: "pick-open-chat", app },
      tab: undefined,
    })),
  }
  return (hits[0]?.match ?? 0) >= NAMED_SCORE
    ? [here, ...groups]
    : [...groups, here]
}

const SCOPE_DETAIL: Record<ScopeKind, string> = {
  space: "Only this space",
  org: "Every space in this organization",
  account: "Every space in this account",
}
const SCOPE_GROUPS: [string, (scope: ShownScope) => boolean][] = [
  ["Organizations and accounts", ({ kind }) => kind !== "space"],
  ["Spaces", ({ kind }) => kind === "space"],
]

function scopesView(input: ViewInput): View {
  const query = normalizeQuery(input.text)
  const row = (scope: ShownScope): Row => ({
    key: `scope:${scope.id}`,
    title: scope.name,
    detail: SCOPE_DETAIL[scope.kind],
    icon: { type: "dot", color: scope.color },
    kind: scope.shortcut ? acceleratorLabel(scope.shortcut) : "",
    action: { type: "scope", id: scope.id },
  })
  const everywhere: Row = {
    key: `scope:${EVERYWHERE}`,
    title: "Everywhere",
    detail: "Every space and account",
    icon: { type: "dot", color: null },
    kind: "",
    action: { type: "scope", id: EVERYWHERE },
  }
  const manage: Row = {
    key: "scope-settings",
    title: "Set Shortcuts and Colors",
    detail: "",
    icon: { type: "glyph", name: "settings" },
    kind: "Ditto",
    action: { type: "command", command: "launcher-settings" },
  }
  const found = (rows: Row[]) =>
    rows.filter(({ title }) => !query || matchScore(query, title) > 0)
  return {
    mode: "scopes",
    groups: [
      { label: "Look in", rows: found([everywhere]) },
      ...SCOPE_GROUPS.map(([label, holds]) => ({
        label,
        rows: found(input.scopes.filter(holds).map(row)),
      })),
      { label: "Ditto", rows: found([manage]) },
    ].filter(({ rows }) => rows.length > 0),
  }
}

/** Only what is in the scope: an app or a chat elsewhere is not. */
function scopedInput(input: ViewInput, scope: ShownScope): ViewInput {
  return {
    ...input,
    agents: agentsIn(input.agents, scope),
    apps: [],
    openLists: [],
    profiles: [],
    commands: [],
    music: null,
    playlists: [],
    chats: { apps: [], chats: [], loading: false },
    // Ditto searches the Space that is open in it.
    results: scope.open ? input.results : [],
  }
}

const openDittoGroup = (connected: boolean): Group => ({
  label: "Your agents",
  rows: connected
    ? []
    : [
        {
          key: "connect",
          title: "Open Ditto to See Your Agents",
          detail: "Sign in there if it asks",
          icon: { type: "glyph", name: "ask" },
          kind: "Ditto",
          action: { type: "command", command: "new-chat" },
        },
      ],
})

export function buildView(given: ViewInput): View {
  if (given.settingsOpen) return settingsView(given)
  if (given.scoping) return scopesView(given)
  const { scope } = given
  const input = scope
    ? scopedInput(given, scope)
    : { ...given, agents: agentsIn(given.agents, null) }
  const { apps, agents, profiles, usage, now, to } = input
  const step = input.listStep
  if (step?.step === "playlists")
    return { mode: "playlists", groups: playlistGroups(step, input) }
  if (step) return { mode: "profiles", groups: profileGroups(step, input) }
  if (to?.step === "pick")
    return {
      mode: "pick",
      groups: to.app
        ? pickerGroups(to.app, input)
        : withOpenApps(pickerGroups(null, input), input),
    }
  if (to?.step === "open-chat")
    return {
      mode: "chat",
      groups: openChatGroup(to.app, input.text, input.files, input.openChats),
    }
  if (to) {
    const problem = chatProblem(to.chat, input.text, input.files)
    return {
      mode: "chat",
      groups: [destinationGroup(to.chat, problem, apps)],
    }
  }
  const hasFiles = input.files.length > 0
  const typed = input.asking || hasFiles ? null : typedCommand(input.text)
  if (typed !== null) return terminalView(typed, input)
  const query = normalizeQuery(input.text)

  // The settings are the bar's own, and everything else is somewhere else.
  const commands = scope
    ? COMMANDS.filter(({ command }) => command === "new-chat" && scope.main)
        .map(commandRow)
        .map((row) => ({
          ...row,
          action: { ...row.action, agentId: scope.main },
        }))
    : COMMANDS.map(commandRow)

  if (!query && !input.asking && !hasFiles && scope) {
    const groups: Group[] = [
      {
        label: "Agents",
        rows: orderAgents(agents, usage, now)
          .slice(0, 8)
          .map((agent) =>
            agentRow(agent, { type: "open-agent", id: agent.id })
          ),
      },
      openDittoGroup(input.connected),
      { label: "Ditto", rows: input.connected ? commands : [] },
    ]
    return { mode: "search", groups: groups.filter((g) => g.rows.length > 0) }
  }

  if (!query && !input.asking && !hasFiles) {
    // Fewer without agents, so the line about them shows without scrolling.
    const shownApps = input.connected ? 8 : 4
    const ran = (running: boolean) =>
      input.commands
        .filter(({ line }) => {
          const run = input.runs[line]
          return run && (run.phase === "running") === running
        })
        .map((command) => shellRow(command, input))
    const groups: Group[] = [
      {
        label: input.music?.playing ? "Now playing" : "Paused",
        rows: input.music ? [nowPlayingRow(input.music)] : [],
      },
      {
        label: "Commands",
        rows: ran(false),
      },
      {
        label: "Time to run",
        rows: dueCommands(input).map((command) => shellRow(command, input)),
      },
      {
        label: "Agents",
        rows: orderAgents(
          agents.filter((agent) => isAtHand(agent, usage, now)),
          usage,
          now
        )
          .slice(0, 6)
          .map((agent) =>
            agentRow(agent, { type: "open-agent", id: agent.id })
          ),
      },
      // Not first, where Return without looking would start it again.
      { label: "Running", rows: ran(true) },
      {
        label: "Apps",
        rows: frequentApps(apps, usage, now, shownApps).map((app) =>
          appRow(app, profiles)
        ),
      },
      openDittoGroup(input.connected),
      {
        label: "Ditto",
        rows: [...commands, settingsRow(input.settings)],
      },
    ]
    // Until there is a shortcut, choosing one is the thing to do here.
    if (!input.settings.shortcut) {
      groups.at(-1)!.rows.pop()
      groups.unshift({ label: "Set up", rows: [settingsRow(input.settings)] })
    }
    return { mode: "search", groups: groups.filter((g) => g.rows.length > 0) }
  }

  const settings = settingsRow(input.settings)
  // With a file attached, only what can take it is worth finding.
  const found = rankApps(
    hasFiles ? apps.filter(chatAppId) : apps,
    query,
    usage,
    now,
    MATCHES
  )
  const toWrite = found.map((hit) => {
    const action = { type: "write-open-chat", app: hit.item } as const
    const tab = { label: "Write", action }
    return { ...hit, row: { ...appRow(hit.item, []), action, tab } }
  })
  const toFind = () => [
    ...found.map((hit) => ({ ...hit, row: appRow(hit.item, profiles) })),
    ...profileHits(query, found[0], input),
    ...rankAgents(agents, query, usage, now, MATCHES).map((hit) => ({
      ...hit,
      row: agentRow(hit.item, { type: "open-agent", id: hit.item.id }),
    })),
    ...rankCommands(input, query),
    ...musicHits(query, input.music),
    ...playlistHits(query, input),
    ...[...commands, settings].map((row) => {
      const match = matchScore(query, row.title)
      // An app or agent of the same name is what was meant.
      return { row, match, score: match - 50 }
    }),
  ]
  const inApps = input.asking ? [] : openChatHits(query, input)
  const scored = [...(hasFiles ? toWrite : toFind()), ...inApps]
    .filter((hit) => hit.match > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MATCHES)
  const matches: Group = {
    label: "Results",
    rows: scored.flatMap(({ row }) =>
      // The app that plays has its buttons right under it.
      input.music && !hasFiles && row.key === `app:${input.music.appId}`
        ? [row, nowPlayingRow(input.music)]
        : [row]
    ),
  }
  const named = input.asking ? [] : namedChats(input)
  const message: Group = { label: "Message", rows: named.map((hit) => hit.row) }
  // Whichever was named better is what Enter opens. A tie stays with the app.
  const byName =
    (named[0]?.score ?? 0) > (scored[0]?.score ?? 0)
      ? [message, matches]
      : [matches, message]
  const best = Math.max(0, ...[...scored, ...named].map((hit) => hit.match))
  const ask = askGroup(input)

  const answer = input.asking || hasFiles ? null : calculate(input.text)
  if (answer) {
    const result: Group = {
      label: "Answer",
      rows: [
        {
          key: "answer",
          title: answer.shown,
          detail: input.text.trim().replace(/\s*=$/, ""),
          icon: { type: "glyph", name: "sum" },
          kind: "",
          action: { type: "copy", text: answer.value },
        },
      ],
    }
    return {
      mode: "search",
      groups: [result, matches, resultGroup(input.results), ask].filter(
        (group) => group.rows.length > 0
      ),
    }
  }
  const link = input.asking || hasFiles ? null : parseLink(input.text)
  if (link && profiles.length > 0)
    return {
      mode: "search",
      groups: [
        linkGroup(link, input),
        matches,
        resultGroup(input.results),
        ask,
      ].filter((group) => group.rows.length > 0),
    }
  const play = input.asking || hasFiles ? null : playGroup(input)
  if (play)
    return {
      mode: "search",
      groups: [
        play,
        ...byName.map((group) => ({
          ...group,
          // A playlist it found is in the first group already.
          rows: group.rows.filter(
            ({ key }) => !play.rows.some((row) => row.key === key)
          ),
        })),
        resultGroup(input.results),
        ask,
      ].filter((group) => group.rows.length > 0),
    }
  if (input.asking || (hasFiles && !query) || readsAsPrompt(input.text, best)) {
    const others = input.asking ? [] : byName
    return {
      mode: "prompt",
      groups: [ask, ...others, resultGroup(input.results)].filter(
        (group) => group.rows.length > 0
      ),
    }
  }
  const main = ask.rows.at(0)
  return {
    mode: "search",
    groups: [
      ...byName,
      resultGroup(input.results),
      {
        label: "Ask",
        rows: main
          ? [
              {
                ...main,
                title: `Ask ${main.title.replace(/^Ask /, "")}`,
                detail: input.text.trim(),
                badge: undefined,
              },
            ]
          : [],
      },
    ].filter((group) => group.rows.length > 0),
  }
}
