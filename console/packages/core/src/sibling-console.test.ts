import { describe, expect, it, vi } from "vitest";
import { siblingConsoleURL } from "./sibling-console";

const at = (hostname: string, port = "", protocol = "https:") => ({ hostname, port, protocol });

it("uses only actual session sibling URLs, and never guesses an unlaunched sibling", () => {
  vi.stubEnv("VITE_SIMULATOR", "true");
  vi.stubGlobal("__CONSOLE_SIMULATOR_URLS__", { developer: "http://127.0.0.1:3257" });
  try {
    expect(siblingConsoleURL("developer", "/dittos/x", at("127.0.0.1", "3152", "http:"))).toBe(
      "http://127.0.0.1:3257/dittos/x",
    );
    expect(siblingConsoleURL("admin", "/", at("127.0.0.1", "3257", "http:"))).toBe("#");
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

describe("siblingConsoleURL", () => {
  it("maps production hosts to the canonical domains", () => {
    expect(siblingConsoleURL("developer", "/dittos/x#keys", at("admin.heyditto.ai"))).toBe(
      "https://developer.heyditto.ai/dittos/x#keys",
    );
    expect(siblingConsoleURL("admin", "orgs/1/dittos/x", at("developer.heyditto.ai"))).toBe(
      "https://admin.heyditto.ai/orgs/1/dittos/x",
    );
  });
  it("swaps worker names on Cloudflare previews", () => {
    expect(
      siblingConsoleURL("developer", "/dittos/x", at("feat-x-console-admin.omni-aura.workers.dev")),
    ).toBe("https://feat-x-console-platform.omni-aura.workers.dev/dittos/x");
  });
  it("swaps local port pairs and falls back to the dev ports", () => {
    expect(siblingConsoleURL("developer", "/dittos/x", at("localhost", "3150", "http:"))).toBe(
      "http://localhost:3250/dittos/x",
    );
    expect(siblingConsoleURL("admin", "/orgs/1", at("localhost", "3592", "http:"))).toBe(
      "http://localhost:3591/orgs/1",
    );
    expect(siblingConsoleURL("admin", "/", at("localhost", "5173", "http:"))).toBe(
      "http://localhost:3100/",
    );
  });
});

it("keeps unified preview console navigation in the same environment", () => {
  expect(
    siblingConsoleURL("developer", "/endpoints", {
      hostname: "pr-2605-admin.heyditto.ai",
      port: "",
      protocol: "https:",
    }),
  ).toBe("https://pr-2605-platform.heyditto.ai/endpoints");
});
