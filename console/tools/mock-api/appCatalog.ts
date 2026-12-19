/**
 * Connected-app tools an endpoint's catalog carries, at the scale production
 * does.
 *
 * The real catalog is hundreds of tools — each connected app contributes dozens
 * of `<app>__<action>` tools in a group named after the app — and the endpoint
 * tool picker was rebuilt around that (DITTO-2393: search instead of a list).
 * A fixture of a dozen tools would hide exactly the problem the picker solves,
 * so this generates the same shape the backend sends: group = app display
 * name, name = `<slug>__<action>`, destructive actions gated by the catalog.
 */
type AppSpec = { slug: string; name: string; read: string[]; write: string[] };

const APPS: AppSpec[] = [
  {
    slug: "jira",
    name: "Jira",
    read: [
      "search issues",
      "get issue",
      "list projects",
      "get project",
      "list sprints",
      "get sprint",
      "list boards",
      "get board",
      "list comments",
      "get transitions",
      "list watchers",
      "get worklog",
      "list versions",
      "list components",
      "find users",
      "get current user",
    ],
    write: [
      "create issue",
      "edit issue",
      "delete issue",
      "transition issue",
      "assign issue",
      "add comment",
      "delete comment",
      "create sprint",
      "move issue to sprint",
      "add worklog",
      "create version",
      "delete version",
      "add watcher",
      "create issue link",
    ],
  },
  {
    slug: "googledrive",
    name: "Google Drive",
    read: [
      "find file",
      "find folder",
      "get file metadata",
      "download file",
      "list permissions",
      "list revisions",
      "list comments",
      "list shared drives",
    ],
    write: [
      "upload file",
      "create folder",
      "move file",
      "copy file",
      "trash file",
      "delete file",
      "create permission",
      "delete permission",
      "create comment",
      "rename file",
    ],
  },
  {
    slug: "gmail",
    name: "Gmail",
    read: [
      "fetch emails",
      "fetch message by id",
      "fetch thread",
      "list labels",
      "list drafts",
      "get profile",
      "search people",
      "get attachment",
      "list filters",
    ],
    write: [
      "send email",
      "reply to thread",
      "forward message",
      "create draft",
      "delete draft",
      "add label to email",
      "create label",
      "delete label",
      "move to trash",
      "delete message",
      "create filter",
    ],
  },
  {
    slug: "hubspot",
    name: "HubSpot",
    read: [
      "search contacts",
      "get contact",
      "search companies",
      "get company",
      "search deals",
      "get deal",
      "list pipelines",
      "list owners",
      "get engagement",
    ],
    write: [
      "create contact",
      "update contact",
      "delete contact",
      "create company",
      "update company",
      "create deal",
      "update deal",
      "delete deal",
      "create note",
      "create task",
      "associate records",
    ],
  },
];

const action = (words: string) => words.replace(/\s+/g, "_");
const title = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/**
 * Slack as production serves it: a registered native app (`appId: "slack"`)
 * that acts through each caller's own Slack chat connection, with
 * `slack_personal_*` tools — no `<app>__` prefix. This is the shape the old
 * picker could not recognise as "each teammate connects their own"
 * (DITTO-2393), so the fixture must carry it.
 */
const nativeSlack = [
  ["list_connections", "List Slack connections", "read"],
  ["get_self", "Get your Slack profile", "read"],
  ["list_threads", "List Slack conversations", "read"],
  ["read_messages", "Read Slack messages", "read"],
  ["search_messages", "Search Slack messages", "read"],
  ["get_send", "Check a pending Slack send", "read"],
  ["verify_send", "Verify a Slack send", "read"],
  ["send_message", "Send a Slack message as you", "write"],
].map(([action, title, kind]) => ({
  name: `slack_personal_${action}`,
  title,
  description: `${title} through your own Slack chat connection.`,
  kind,
  group: "Slack",
  appId: "slack",
  enabled: true,
  requiresApproval: kind === "write",
  tier: kind === "write" ? "gated" : "read",
  tierSource: "catalog",
}));

export const appCatalogTools = [
  ...nativeSlack,
  ...APPS.flatMap((app) => [
    ...app.read.map((words) => ({
      name: `${app.slug}__${action(words)}`,
      title: `${app.name}: ${words}`,
      description: `${title(words)} in the connected ${app.name} account.`,
      kind: "read",
      group: app.name,
      enabled: true,
      requiresApproval: false,
      tier: "read",
      tierSource: "catalog",
    })),
    ...app.write.map((words) => ({
      name: `${app.slug}__${action(words)}`,
      title: `${app.name}: ${words}`,
      description: `${title(words)} in the connected ${app.name} account.`,
      kind: "write",
      group: app.name,
      enabled: true,
      requiresApproval: true,
      tier: "gated",
      tierSource: "catalog",
    })),
  ]),
];

/** Display names for the connections status route. */
export const appCatalogNames: Record<string, string> = {
  ...Object.fromEntries(APPS.map((app) => [app.slug, app.name])),
  slack: "Slack",
};

/**
 * The backend's connection label for one catalog tool
 * (pkg/api/v5/inference_tool_connection.go): a registered app with per-user
 * credentials, a connected app or a personal MCP server is each caller's own
 * account; an organization MCP server is shared; Ditto's tools need none.
 */
export function withConnection<T extends { name: string; group: string; appId?: string }>(
  tool: T,
  companyPrefixes: Set<string>,
): T & { connection: "member" | "shared" | "none"; connectionApp?: string } {
  if (tool.appId) return { ...tool, connection: "member", connectionApp: tool.appId };
  const cut = tool.name.indexOf("__");
  if (cut <= 0) return { ...tool, connection: "none" };
  const prefix = tool.name.slice(0, cut).toLowerCase();
  if (tool.group.startsWith("mcp: ") && companyPrefixes.has(prefix))
    return { ...tool, connection: "shared" };
  return { ...tool, connection: "member", connectionApp: prefix };
}
