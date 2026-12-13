import { orgMember } from "./org-member";
import type { Scenario } from "./types";

// A representative large catalog in the production response shape. These are
// synthetic operations for UX trials, not a claim about Jira's live catalog.
const actions = ["Search", "Get", "Create", "Update", "Delete", "List"];
const descriptions: Record<string, (resource: string) => string> = {
  Search: (resource) => `Find ${resource} matching a text query or filters in Jira.`,
  Get: (resource) => `Read the details of one Jira ${resource.replace(/s$/, "")} by its ID.`,
  List: (resource) => `Browse a paginated collection of Jira ${resource}, without a search query.`,
  Create: (resource) =>
    `Add a new Jira ${resource.replace(/s$/, "")} using the supplied fields. Changes data.`,
  Update: (resource) =>
    `Change fields on an existing Jira ${resource.replace(/s$/, "")} by ID. Changes data.`,
  Delete: (resource) =>
    `Remove an existing Jira ${resource.replace(/s$/, "")} by ID. Deletes data.`,
};
const resources = ["issues", "projects", "comments", "sprints", "boards", "worklogs"];

export const toolCatalog: Scenario = {
  name: "tool-catalog",
  label: "Large tool catalog",
  description:
    "A connected Jira catalog, a partially selected endpoint, and an unavailable built-in tool.",
  qa: {
    workspace: { admin: { kind: "personal" }, developer: { kind: "personal" } },
    routes: { admin: ["/"], developer: ["/endpoints/__first_endpoint__?tab=tools"] },
  },
  build: (base) => {
    const state = base;
    for (const action of actions) {
      for (const resource of resources) {
        state.mcpTools.push({
          name: `jira__${action.toLowerCase()}_${resource}`,
          title: `${action} ${resource}`,
          description: descriptions[action]!(resource),
          group: "Jira",
          kind: ["Create", "Update", "Delete"].includes(action) ? "write" : "read",
          // Connected tools are available when the runtime offers them. Account-
          // gated unavailable coverage belongs to the built-in catalog below.
          enabled: true,
          mcpServerId: "conn-jira",
          requiresApproval: ["Create", "Update", "Delete"].includes(action),
          tierSource: "annotations",
        });
      }
    }
    // This scenario's Jira is the connected catalog under test; the base
    // world's generated app catalogs would add a second, overlapping Jira.
    state.appCatalogTools = [];
    const endpoint = state.endpoints[0];
    endpoint.tools = ["search_memories", "jira__search_issues"];
    endpoint.toolApprovalMode = "park";
    endpoint.autoApproveTools = [];
    // These trial calls belong to the personal endpoint being configured, not
    // the base fixture's organization endpoint. Keep one different endpoint to
    // exercise origin labels without hiding workspace-wide queue scope.
    const another = state.endpoints.find((entry) => !entry.companyId && entry.id !== endpoint.id);
    const pending = state.toolApprovals.filter((entry) => entry.status === "pending");
    pending.forEach((entry, index) => {
      entry.companyId = "";
      entry.endpointId = index < 2 ? endpoint.id : (another?.id ?? endpoint.id);
    });
    return state;
  },
};

export const toolCatalogSlow: Scenario = {
  ...toolCatalog,
  name: "tool-catalog-slow",
  label: "Large catalog, slow API",
  description: "The same tool catalog with 900ms responses.",
  latencyMs: 900,
};

export const toolCatalogMember: Scenario = {
  ...toolCatalog,
  name: "tool-catalog-member",
  label: "Large catalog, read-only member",
  description: "An organization member inspecting tools without management access.",
  qa: orgMember.qa,
  build: (base) => orgMember.build(toolCatalog.build(base)),
};
