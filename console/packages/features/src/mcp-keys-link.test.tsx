/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MCPKeysLink } from "./agents/AgentsPanels";

const mocks = vi.hoisted(() => ({ apiBase: "https://api.heyditto.ai" }));

vi.mock("@heyditto/console-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@heyditto/console-core")>();
  return {
    ...actual,
    getAPIBase: () => mocks.apiBase,
    getDittoAppURL: (apiBase = mocks.apiBase) => actual.getDittoAppURL(apiBase),
    appendAPIBase: (url: URL, apiBase = mocks.apiBase) => actual.appendAPIBase(url, apiBase),
  };
});

afterEach(cleanup);

// DITTO-2128: personal MCP keys have one home, the Ditto app. The console
// links there instead of offering a second editor for the same keys.
describe("MCPKeysLink", () => {
  it("links to the app's MCP page and offers no key editor", () => {
    render(() => <MCPKeysLink mcpURL="https://api.heyditto.ai/mcp" />);
    const link = screen.getByRole("link", { name: "Manage MCP keys in the Ditto app" });
    expect(link.getAttribute("href")).toBe("https://app.heyditto.ai/connections/mcp");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(screen.getByText("https://api.heyditto.ai/mcp")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /create key/i })).toBeNull();
    expect(screen.queryByLabelText("Key name")).toBeNull();
  });

  it("keeps a preview backend selected on the app it links to", () => {
    mocks.apiBase = "https://staging-api.heyditto.ai";
    render(() => <MCPKeysLink mcpURL="https://staging-api.heyditto.ai/mcp" />);
    expect(
      screen.getByRole("link", { name: "Manage MCP keys in the Ditto app" }).getAttribute("href"),
    ).toBe(
      "https://staging-app.heyditto.ai/connections/mcp?apiBase=https%3A%2F%2Fstaging-api.heyditto.ai",
    );
    mocks.apiBase = "https://api.heyditto.ai";
  });
});
