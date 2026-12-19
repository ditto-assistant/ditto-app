import { describe, expect, it } from "vitest";
import { isManager, joinLinkFor, roleRank } from "./companies";
import { normalizeApp, scopeLabel } from "./graphs";
import { endpointSnippets, harnessLabel, normalizeEndpoint } from "./inference";
import { atLimit, usageLabel } from "./account";

describe("companies", () => {
  it("builds join links for the Ditto app from a token or a server URL", () => {
    expect(joinLinkFor({ token: "tok 1" })).toBe("https://app.heyditto.ai/companies/join/tok%201");
    expect(
      joinLinkFor({ url: "https://x/companies/join/abc?y=1" }, "https://staging-app.heyditto.ai"),
    ).toBe("https://staging-app.heyditto.ai/companies/join/abc");
  });
  it("ranks roles the way the backend ACL does", () => {
    expect(roleRank("owner")).toBeGreaterThan(roleRank("admin"));
    expect(roleRank("admin")).toBeGreaterThan(roleRank("editor"));
    expect(roleRank("member")).toBe(roleRank("editor"));
    expect(roleRank("viewer")).toBe(1);
    expect(isManager("admin")).toBe(true);
    expect(isManager("viewer")).toBe(false);
  });
});

describe("graphs and apps", () => {
  it("fills backend omissions with safe defaults", () => {
    const app = normalizeApp({ appID: "a1", name: "A" });
    expect(app.kind).toBe("app");
    expect(app.enabled).toBe(false);
    expect(app.parentAppID).toBe("");
  });
  it("labels consent scopes in plain language", () => {
    expect(scopeLabel("memories:read:main")).toMatch(/main memory/);
    expect(scopeLabel("unknown:scope")).toBe("unknown:scope");
  });
});

describe("inference", () => {
  it("normalizes endpoints including the organization facet", () => {
    const endpoint = normalizeEndpoint({ id: "e1", slug: "fable-work" });
    expect(endpoint.companyId).toBe("");
    expect(endpoint.spendPeriod).toBe("monthly");
    expect(endpoint.aliases).toEqual({});
    expect(normalizeEndpoint({ id: "e2", slug: "x", companyId: "c1" }).companyId).toBe("c1");
  });
  it("renders client snippets against the endpoint slug", () => {
    const snippets = endpointSnippets("https://api.test/v1", "fable-work");
    expect(snippets.curl).toContain('"model":"fable-work"');
    expect(snippets.claudeCode).toContain('ANTHROPIC_BASE_URL="https://api.test"');
    expect(snippets.codex).toContain('base_url = "https://api.test/v1"');
  });
  it("strips /v1 only for Claude Code on the production inference host", () => {
    const snippets = endpointSnippets("https://inference.heyditto.ai/v1", "slug");
    expect(snippets.claudeCode).toContain('ANTHROPIC_BASE_URL="https://inference.heyditto.ai"');
    expect(snippets.codex).toContain('base_url = "https://inference.heyditto.ai/v1"');
    expect(snippets.python).toContain('base_url="https://inference.heyditto.ai/v1"');
  });
  it("labels harnesses", () => {
    expect(harnessLabel("claude-code")).toBe("Claude Code");
    expect(harnessLabel("")).toBe("Chat client");
  });
});

describe("entitlements", () => {
  it("reports caps and labels", () => {
    expect(atLimit({ resource: "app", limit: 3, used: 3 })).toBe(true);
    expect(atLimit({ resource: "app", limit: -1, used: 99 })).toBe(false);
    expect(usageLabel({ resource: "app", limit: 3, used: 1 })).toBe("1 of 3");
    expect(usageLabel(undefined)).toBeNull();
  });
});
