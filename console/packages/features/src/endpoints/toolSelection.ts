import type { MCPTool } from "@heyditto/api-client";

/** Change only the offered, available tools; preserve selections outside scope. */
export function changeToolSelection(selected: string[], tools: MCPTool[], enabled: boolean) {
  const next = new Set(selected);
  for (const tool of tools) {
    if (tool.enabled === false) continue;
    if (enabled) next.add(tool.name);
    else next.delete(tool.name);
  }
  return [...next];
}

export function groupTools(tools: MCPTool[], term: string) {
  const tokens = term.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map<string, MCPTool[]>();
  for (const tool of tools) {
    const group = tool.group || "Ditto";
    const searchable = [group, tool.name, tool.title, tool.description].join(" ").toLowerCase();
    if (!tokens.every((token) => searchable.includes(token))) continue;
    groups.set(group, [...(groups.get(group) ?? []), tool]);
  }
  return [...groups.entries()];
}

/** Mirrors the backend's NormalizeRequiredConnections. */
export const APP_SLUG = /^[a-z0-9]+(_[a-z0-9]+)*$/;
/** Per list, as the backend caps each one. */
export const MAX_MEMBER_APPS = 20;

const isApp = (app: string) => APP_SLUG.test(app) && app.length <= 64;

/**
 * The `<app>` of `<app>__<action>`: how a Composio app or an MCP server names
 * its tools. Only a fallback for backends that do not label tools themselves.
 */
export function appOf(name: string): string {
  const cut = name.indexOf("__");
  if (cut <= 0) return "";
  const app = name.slice(0, cut).toLowerCase();
  return isApp(app) ? app : "";
}

/**
 * Whose account a tool acts through when the endpoint runs it, as the backend
 * reports it (DITTO-2393):
 *
 * - `member`: each caller's own account (Slack, Gmail, Jira, …). It cannot be
 *   shared: a teammate who has not connected it simply does not have it.
 * - `shared`: a connection the organization made once (its MCP servers).
 * - `none`: a Ditto tool that needs no account.
 * - `unknown`: an older backend that does not say. The picker then falls back
 *   to the tool-name guess it used before, rather than inventing an answer.
 */
export type Connection = "member" | "shared" | "none" | "unknown";

export function toolConnection(tool: MCPTool): Connection {
  return tool.connection ?? "unknown";
}

/**
 * The slug `requiredConnections` / `optionalConnections` take for this tool's
 * account, or "" when it has none — or none the backend can enforce.
 *
 * The backend's own label wins. Guessing from the name is what listed the
 * native Slack app (`slack_personal_*`) as a shared tool, so it is only used
 * when the backend gave no label at all.
 */
export function toolApp(tool: MCPTool): string {
  if (tool.connection !== undefined) {
    if (tool.connection !== "member") return "";
    const app = (tool.connectionApp ?? "").toLowerCase();
    return isApp(app) ? app : "";
  }
  const id = (tool.appId ?? "").toLowerCase();
  if (isApp(id)) return id;
  return appOf(tool.name);
}

/**
 * Every tool name that belongs to `app`, for removing the app completely.
 *
 * The catalog alone is not enough (review, console#166): a selected tool can be
 * unavailable right now (`enabled: false`) or missing from this catalog (its
 * connection dropped, the tool retired). Left in `tools`, such a name would
 * come back on the shared connection once it is available again, after its app
 * was unpinned. So: every catalog tool of the app whatever its availability,
 * plus each stored name the catalog no longer carries, recognised by name —
 * `<app>__<action>` (connected apps, MCP), or `<app>_<action>` for a name with
 * no `__` (registered apps such as `slack_personal_*`).
 */
export function appToolNames(
  app: string,
  stored: string[],
  catalog: MCPTool[],
  /** Other apps the caller knows of (pinned lists), besides the catalog's. */
  otherApps: string[] = [],
): Set<string> {
  const out = new Set<string>();
  if (!app) return out;
  const known = new Map(catalog.map((tool) => [tool.name, tool]));
  // `<app>_<action>` is ambiguous when slugs carry underscores: a stale
  // `jira_service_desk_comment` may be app `jira_service_desk`'s. A longer app
  // we know of (catalog or pinned lists) that also prefixes the name owns it.
  const longer = [...new Set([...catalog.map(toolApp), ...otherApps])].filter(
    (other) => other && other !== app && other.startsWith(`${app}_`),
  );
  for (const tool of catalog) if (toolApp(tool) === app) out.add(tool.name);
  for (const name of stored) {
    const tool = known.get(name);
    if (tool) {
      if (toolApp(tool) === app) out.add(name);
      continue;
    }
    const lower = name.toLowerCase();
    if (appOf(name) === app) out.add(name);
    else if (
      !lower.includes("__") &&
      lower.startsWith(`${app}_`) &&
      !longer.some((other) => lower.startsWith(`${other}_`))
    )
      out.add(name);
  }
  return out;
}

/** The one app every tool in a source belongs to, or "" when they disagree. */
export function sourceApp(tools: MCPTool[]): string {
  const apps = new Set(tools.map(toolApp));
  if (apps.size !== 1) return "";
  return [...apps][0] ?? "";
}

/** The one connection every tool in a source has, or "unknown" when mixed. */
export function sourceConnection(tools: MCPTool[]): Connection {
  const kinds = new Set(tools.map(toolConnection));
  return kinds.size === 1 ? ([...kinds][0] ?? "unknown") : "unknown";
}

/**
 * Whether an app's tools are pinned to each caller, and whether a caller
 * without it is refused.
 *
 * - `shared`: not on either list. For a `member` tool that means each caller's
 *   own account if they have one, unpinned (a same-named organization server
 *   could answer instead); for an older backend it is the shared connection.
 * - `required`: each caller's OWN connection, and a caller who never connected
 *   it is refused with a link to do so.
 * - `optional`: each caller's own connection as well, never anyone else's, but
 *   a caller without it is not refused — they simply have none of its tools.
 *
 * Both member modes are pinned the same way server-side; only admission differs.
 */
export type MemberMode = "shared" | "required" | "optional";

export function memberMode(app: string, required: string[], optional: string[]): MemberMode {
  if (!app) return "shared";
  if (required.includes(app)) return "required";
  if (optional.includes(app)) return "optional";
  return "shared";
}

/** Move one app between modes; the two member lists never overlap. */
export function withMemberMode(
  app: string,
  mode: MemberMode,
  lists: { required: string[]; optional: string[] },
): { required: string[]; optional: string[] } {
  const required = lists.required.filter((item) => item !== app);
  const optional = lists.optional.filter((item) => item !== app);
  if (mode === "required") required.push(app);
  if (mode === "optional") optional.push(app);
  return { required: required.sort(), optional: optional.sort() };
}

export type SourceEntry = {
  /** The catalog group label, e.g. "mcp: GitHub" or "Jira". */
  group: string;
  tools: MCPTool[];
  /** The app slug when the whole source is one connected app, else "". */
  app: string;
  /** Whose account the source's tools act through. */
  connection: Connection;
};

export function sourcesOf(tools: MCPTool[]): SourceEntry[] {
  return groupTools(tools, "").map(([group, members]) => ({
    group,
    tools: members,
    app: sourceApp(members),
    connection: sourceConnection(members),
  }));
}

/** Human label for a catalog group: `mcp: GitHub` reads as GitHub (server). */
export function sourceLabel(group: string): string {
  if (group === "built-in") return "Ditto";
  if (group === "settings") return "Ditto settings";
  const server = group.match(/^mcp:\s*(.+)$/i);
  return server ? `${server[1]} (server)` : group;
}

export type SearchHit = SourceEntry & {
  /** The matching tools only; `tools` keeps the whole source. */
  matches: MCPTool[];
  /** The query named the source itself, not just some of its tools. */
  sourceMatch: boolean;
};

/**
 * Search the catalog rather than list it. Every token must appear in the
 * source's name or the tool's name, title or description. Sources whose own
 * name matches come first (searching "jira" should put Jira above every tool
 * that mentions Jira in passing), then by how many tools matched.
 */
export function searchSources(sources: SourceEntry[], term: string): SearchHit[] {
  const tokens = term.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const hits: SearchHit[] = [];
  for (const source of sources) {
    const sourceText = `${source.group} ${sourceLabel(source.group)} ${source.app}`.toLowerCase();
    const sourceMatch = tokens.every((token) => sourceText.includes(token));
    const matches = sourceMatch
      ? source.tools
      : source.tools.filter((tool) => {
          const text = [sourceText, tool.name, tool.title, tool.description]
            .join(" ")
            .toLowerCase();
          return tokens.every((token) => text.includes(token));
        });
    if (matches.length) hits.push({ ...source, matches, sourceMatch });
  }
  return hits.sort(
    (a, b) =>
      Number(b.sourceMatch) - Number(a.sourceMatch) ||
      b.matches.length - a.matches.length ||
      a.group.localeCompare(b.group),
  );
}

export type MemberEntry = {
  /** The app slug, or `source:<group>` for a per-user source with none. */
  key: string;
  /** "" when the backend cannot enforce Required/Optional for this source. */
  app: string;
  tools: MCPTool[];
  chosen: MCPTool[];
  groups: string[];
  /** On requiredConnections or optionalConnections. */
  pinned: boolean;
};

/**
 * The enabled half of the picker, in the two lists people think in: tools the
 * team uses through one shared connection, and apps each teammate connects
 * themselves.
 *
 * A tool belongs to the teammates' list when its app is pinned (required or
 * optional), or when the backend says it runs on each caller's own account —
 * Slack, Gmail, Jira and the like are never shared, whatever the endpoint has
 * set, so listing them as shared would be a false statement. Only selected,
 * available tools count; a pinned app is listed even with nothing selected so
 * the page can say its connection is unused.
 */
export function partitionSelection(
  sources: SourceEntry[],
  selected: Set<string>,
  memberApps: string[],
  /**
   * False for a personal endpoint: it has no teammates, so everything enabled
   * is one list and nothing may disappear into a section that is not shown.
   */
  splitMembers = true,
): {
  shared: Array<SourceEntry & { chosen: MCPTool[] }>;
  member: MemberEntry[];
} {
  const pinned = new Set(memberApps);
  const shared: Array<SourceEntry & { chosen: MCPTool[] }> = [];
  const member = new Map<string, MemberEntry & { groupSet: Set<string> }>();
  const entry = (key: string, app: string) => {
    let found = member.get(key);
    if (!found) {
      found = {
        key,
        app,
        tools: [],
        chosen: [],
        groups: [],
        groupSet: new Set(),
        pinned: pinned.has(app),
      };
      member.set(key, found);
    }
    return found;
  };
  for (const app of memberApps) entry(app, app);
  for (const source of sources) {
    const sharedTools: MCPTool[] = [];
    const sharedChosen: MCPTool[] = [];
    for (const tool of source.tools) {
      const app = toolApp(tool);
      const on = tool.enabled !== false && selected.has(tool.name);
      const target =
        app && pinned.has(app)
          ? entry(app, app)
          : splitMembers && toolConnection(tool) === "member"
            ? entry(app || `source:${source.group}`, app)
            : undefined;
      if (target) {
        target.tools.push(tool);
        target.groupSet.add(source.group);
        if (on) target.chosen.push(tool);
      } else {
        sharedTools.push(tool);
        if (on) sharedChosen.push(tool);
      }
    }
    if (sharedChosen.length) shared.push({ ...source, tools: sharedTools, chosen: sharedChosen });
  }
  const pinnedFirst = [...memberApps.map((app) => member.get(app)!)];
  const rest = [...member.values()]
    .filter((found) => !found.pinned && found.chosen.length > 0)
    .sort((a, b) => a.key.localeCompare(b.key));
  return {
    shared,
    member: [...pinnedFirst, ...rest].map(({ groupSet, ...found }) => ({
      ...found,
      groups: [...groupSet],
    })),
  };
}

/** Describe only the reviewed tool's current, confirmed state. */
export function toolReviewStatus(state: {
  available: boolean;
  selected: boolean;
  pending: boolean;
  policyPending?: boolean;
  mode: string;
  autoRun: boolean;
}) {
  if (!state.available) return "Unavailable · cannot run";
  if (state.pending)
    return state.selected ? "Selected · not saved yet" : "Not selected · not saved yet";
  if (!state.selected) return "Not enabled · cannot run";
  if (state.policyPending) return "Enabled · policy change not saved yet";
  if (state.mode === "park")
    return state.autoRun ? "Enabled · Runs without asking" : "Enabled · Requires approval";
  return state.mode === "warn" ? "Enabled · Runs, but is recorded" : "Enabled · Runs unattended";
}
