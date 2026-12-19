import { describe, expect, it } from "vitest";
import type { MCPTool } from "@heyditto/api-client";
import {
  appOf,
  appToolNames,
  changeToolSelection,
  groupTools,
  memberMode,
  partitionSelection,
  searchSources,
  sourceLabel,
  sourcesOf,
  toolApp,
  toolReviewStatus,
  withMemberMode,
} from "./toolSelection";

const tools = [
  {
    name: "j__read",
    title: "Read issues",
    description: "Read a project",
    group: "Jira",
    enabled: true,
  },
  {
    name: "j__write",
    title: "Edit issues",
    description: "Update a project",
    group: "Jira",
    enabled: true,
  },
  {
    name: "j__delete",
    title: "Delete issues",
    description: "Remove a project",
    group: "Jira",
    enabled: false,
  },
  {
    name: "g__read",
    title: "Read issues",
    description: "Read a repository",
    group: "GitHub",
    enabled: true,
  },
] as MCPTool[];

describe("tool selection scope", () => {
  it("finds the entire connection by group even when no operation contains its name", () => {
    expect(groupTools(tools, "  JIRA  ")[0][1]).toEqual(tools.slice(0, 3));
  });
  it.each(["Jira comment", "comment JIRA", "  jira   comment  "])(
    "matches source and operation words together for %s",
    (query) => {
      const comments = ["Search", "Get", "Create", "Update", "Delete", "List"].map((action) => ({
        ...tools[0],
        name: `jira__${action.toLowerCase()}_comments`,
        title: `${action} comments`,
        description:
          action === "Search"
            ? "Find comments matching a text query or filters in Jira."
            : `${action} a Jira comment`,
      }));
      expect(groupTools([...comments, ...tools], query)).toEqual([["Jira", comments]]);
    },
  );
  it("adds an available group in one selection without selecting unavailable tools or dropping unknown selections", () => {
    expect(
      changeToolSelection(["legacy_tool", "g__read", "j__read"], tools.slice(0, 3), true),
    ).toEqual(["legacy_tool", "g__read", "j__read", "j__write"]);
  });
  it("removes only matched tools, keeping sibling and other-connection selections", () => {
    const jira = groupTools(tools, "Jira")[0][1];
    const matches = groupTools(jira, "edit")[0][1];
    expect(changeToolSelection(["j__read", "j__write", "g__read"], matches, false)).toEqual([
      "j__read",
      "g__read",
    ]);
  });
});

describe("reviewed tool execution status", () => {
  it("does not claim inactive or pending tools run in any approval mode", () => {
    for (const mode of ["park", "warn", "off"]) {
      for (const autoRun of [true, false]) {
        const state = { mode, autoRun, available: true, selected: true, pending: false };
        expect(toolReviewStatus({ ...state, available: false })).toBe("Unavailable · cannot run");
        expect(toolReviewStatus({ ...state, selected: false })).toBe("Not enabled · cannot run");
        expect(toolReviewStatus({ ...state, policyPending: true })).toBe(
          "Enabled · policy change not saved yet",
        );
        expect(toolReviewStatus({ ...state, pending: true })).toBe("Selected · not saved yet");
        expect(toolReviewStatus({ ...state, pending: true, selected: false })).toBe(
          "Not selected · not saved yet",
        );
        expect(toolReviewStatus({ ...state, pending: true, available: false })).toBe(
          "Unavailable · cannot run",
        );
      }
    }
  });
  it("describes approval only for available selected confirmed tools", () => {
    const state = { available: true, selected: true, pending: false, autoRun: false };
    expect(toolReviewStatus({ ...state, mode: "park" })).toBe("Enabled · Requires approval");
    expect(toolReviewStatus({ ...state, mode: "park", autoRun: true })).toBe(
      "Enabled · Runs without asking",
    );
    expect(toolReviewStatus({ ...state, mode: "warn" })).toBe("Enabled · Runs, but is recorded");
    expect(toolReviewStatus({ ...state, mode: "off" })).toBe("Enabled · Runs unattended");
  });
});

describe("share vs teammates connect their own (DITTO-2393)", () => {
  const t = (name: string, group: string, overrides: Partial<MCPTool> = {}) =>
    ({
      name,
      title: name,
      description: "",
      group,
      enabled: true,
      kind: "read",
      requiresApproval: false,
      ...overrides,
    }) as MCPTool;

  it("reads the app off a tool name, and only a valid app slug", () => {
    expect(appOf("jira__create_issue")).toBe("jira");
    expect(appOf("Google_Drive__find")).toBe("google_drive");
    expect(appOf("search_memories")).toBe("");
    expect(appOf("__x")).toBe("");
    expect(appOf("bad-slug__x")).toBe("");
  });

  it("moves an app between modes without ever listing it twice", () => {
    const lists = { required: ["github", "jira"], optional: ["slack"] };
    expect(withMemberMode("jira", "optional", lists)).toEqual({
      required: ["github"],
      optional: ["jira", "slack"],
    });
    expect(withMemberMode("slack", "required", lists)).toEqual({
      required: ["github", "jira", "slack"],
      optional: [],
    });
    expect(withMemberMode("jira", "shared", lists)).toEqual({
      required: ["github"],
      optional: ["slack"],
    });
    expect(memberMode("slack", lists.required, lists.optional)).toBe("optional");
    expect(memberMode("", lists.required, lists.optional)).toBe("shared");
  });

  it("puts a source whose name matches above tools that merely mention it", () => {
    const sources = sourcesOf([
      t("jira__search", "Jira"),
      t("jira__create", "Jira"),
      t("slack__send", "Slack", { description: "Post a Jira link to a channel" }),
      t("slack__list", "Slack"),
    ]);
    const hits = searchSources(sources, "jira");
    expect(hits.map((hit) => hit.group)).toEqual(["Jira", "Slack"]);
    expect(hits[0]!.sourceMatch).toBe(true);
    expect(hits[0]!.matches).toHaveLength(2);
    expect(hits[1]!.matches.map((tool) => tool.name)).toEqual(["slack__send"]);
    expect(searchSources(sources, "   ")).toEqual([]);
  });

  it("splits enabled tools into shared sources and member apps", () => {
    const sources = sourcesOf([
      t("jira__search", "Jira"),
      t("jira__create", "Jira"),
      t("search_web", "built-in"),
      t("github__list", "mcp: GitHub"),
      t("github__off", "mcp: GitHub", { enabled: false }),
    ]);
    const { shared, member } = partitionSelection(
      sources,
      new Set(["jira__search", "search_web", "github__off"]),
      ["jira", "linear"],
    );
    // A selected but unavailable tool counts for nothing, so GitHub is absent.
    expect(shared.map((source) => [source.group, source.chosen.map((x) => x.name)])).toEqual([
      ["built-in", ["search_web"]],
    ]);
    expect(member).toEqual([
      expect.objectContaining({ app: "jira", groups: ["Jira"] }),
      expect.objectContaining({ app: "linear", tools: [], chosen: [] }),
    ]);
    expect(member[0]!.chosen.map((x) => x.name)).toEqual(["jira__search"]);
    expect(sourceLabel("mcp: GitHub")).toBe("GitHub (server)");
    expect(sourceLabel("built-in")).toBe("Ditto");
  });
});

describe("the backend's connection label wins over the tool name", () => {
  const base = {
    title: "",
    description: "",
    group: "g",
    enabled: true,
    kind: "read",
    requiresApproval: false,
  };
  it("uses connectionApp for a member tool whose name has no prefix", () => {
    expect(
      toolApp({
        ...base,
        name: "slack_personal_read_messages",
        connection: "member",
        connectionApp: "slack",
      } as MCPTool),
    ).toBe("slack");
  });
  it("gives a shared or account-free tool no app, whatever its name says", () => {
    expect(toolApp({ ...base, name: "linear__search", connection: "shared" } as MCPTool)).toBe("");
    expect(toolApp({ ...base, name: "jira__search", connection: "none" } as MCPTool)).toBe("");
  });
  it("falls back to appId, then the prefix, only for an unlabelled backend", () => {
    expect(toolApp({ ...base, name: "slack_personal_x", appId: "slack" } as MCPTool)).toBe("slack");
    expect(toolApp({ ...base, name: "jira__search" } as MCPTool)).toBe("jira");
    expect(toolApp({ ...base, name: "search_web" } as MCPTool)).toBe("");
  });
});

describe("appToolNames: everything Remove must take", () => {
  const t = (name: string, overrides: Partial<MCPTool> = {}) =>
    ({
      name,
      title: name,
      description: "",
      group: "g",
      enabled: true,
      kind: "read",
      requiresApproval: false,
      ...overrides,
    }) as MCPTool;
  it("takes unavailable and uncatalogued names, and nothing of another app", () => {
    const names = appToolNames(
      "jira",
      ["jira__search", "jira__absent", "github__list", "jira_cloud__x", "search_web"],
      [t("jira__search"), t("jira__disabled", { enabled: false }), t("github__list")],
    );
    expect([...names].sort()).toEqual(["jira__absent", "jira__disabled", "jira__search"]);
  });
  it("recognises a registered app's names, labelled or stale", () => {
    const names = appToolNames(
      "slack",
      ["slack_personal_read", "slack_personal_retired", "slackbot__x"],
      [t("slack_personal_read", { connection: "member", connectionApp: "slack" })],
    );
    expect([...names].sort()).toEqual(["slack_personal_read", "slack_personal_retired"]);
  });
  // Review (console#166): `jira_` must not take a longer known app's stale name.
  it("leaves a stale name to a longer app it knows of", () => {
    const names = appToolNames(
      "jira",
      ["jira_service_desk_comment", "jira_search_stale"],
      [t("jira_service_desk_list", { connection: "member", connectionApp: "jira_service_desk" })],
      [],
    );
    expect([...names]).toEqual(["jira_search_stale"]);
    const pinnedOnly = appToolNames(
      "jira",
      ["jira_service_desk_comment"],
      [],
      ["jira_service_desk"],
    );
    expect(pinnedOnly.size).toBe(0);
  });
  it("takes nothing for an empty app", () => {
    expect(appToolNames("", ["a__b"], [t("a__b")]).size).toBe(0);
  });
});
