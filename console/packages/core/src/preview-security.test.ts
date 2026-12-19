import { describe, expect, it } from "vitest";
import { previewAPIConnectSource, previewConnectSources } from "./preview-security";

function requestFor(hostname: string, forwarded?: string) {
  const headers = new Headers();
  if (forwarded) headers.set("X-Ditto-Preview-Host", forwarded);
  return new Request(`https://${hostname}/`, { headers });
}

describe("preview connect-src sources", () => {
  it("pins canonical preview hosts to their own environment", () => {
    for (const host of ["pr-78-admin.heyditto.ai", "localhost", "pr-77-platform.heyditto.ai"]) {
      const request = requestFor("pr-77-admin.heyditto.ai", host);
      expect(previewConnectSources(request, "admin")).toEqual(["https://pr-77-api.heyditto.ai"]);
      expect(previewAPIConnectSource(request, "platform")).toBeNull();
    }
  });

  // The whole point of computing this per request: production must never gain
  // the ability to talk to anything outside the enumerated list.
  it("adds nothing on production consoles", () => {
    for (const host of ["developer.heyditto.ai", "admin.heyditto.ai", "heyditto.ai"]) {
      expect(previewConnectSources(requestFor(host), "platform")).toEqual([]);
    }
  });

  it("allows a canonical PR environment exactly its own API", () => {
    expect(previewConnectSources(requestFor("pr-2605-platform.heyditto.ai"), "platform")).toEqual([
      "https://pr-2605-api.heyditto.ai",
    ]);
    // The service must match the host, so the admin worker cannot widen the
    // platform host's policy.
    expect(previewConnectSources(requestFor("pr-2605-platform.heyditto.ai"), "admin")).toEqual([]);
  });

  // A preview channel chooses its backend at runtime with ?apiBase=, so the
  // exact origin is unknowable here. Before this, be-N lanes were unreachable
  // from any console: the selection was accepted and the browser blocked it.
  it("allows the first-party domain on a Cloudflare preview channel", () => {
    const sources = previewConnectSources(
      requestFor("feat-tool-engine-console-platform.omni-aura.workers.dev"),
      "platform",
    );
    expect(sources).toEqual(["https://*.heyditto.ai"]);
  });

  it("also allows a local backend during development", () => {
    const sources = previewConnectSources(requestFor("localhost"), "platform");
    expect(sources).toContain("http://localhost:*");
    expect(sources).toContain("https://*.heyditto.ai");
  });

  // The controller forwards the real host; a lookalike must not earn a preview
  // policy just by ending in something familiar.
  it("refuses lookalike hosts", () => {
    for (const host of [
      "pr-2605-platform.heyditto.ai.evil.test",
      "omni-aura.workers.dev.evil.test",
      "notlocalhost",
    ]) {
      expect(previewConnectSources(requestFor(host), "platform")).toEqual([]);
    }
  });

  // The controller proxies preview assets, so the Worker's own URL is not always
  // the browser's address — but only once the real host has already proven this
  // is not production.
  it("honours the forwarded preview host between preview hosts", () => {
    const sources = previewConnectSources(
      requestFor("pr-77-admin.heyditto.ai", "pr-77-admin.heyditto.ai"),
      "admin",
    );
    expect(sources).toEqual(["https://pr-77-api.heyditto.ai"]);
  });

  // The header is attacker-supplied on anything the edge does not strip, and the
  // response carries no Vary for it, so a cache in front would hand the widened
  // policy to every later visitor. A header must never promote a host.
  it("ignores a forwarded preview host on a production console", () => {
    for (const production of ["developer.heyditto.ai", "admin.heyditto.ai", "heyditto.ai"]) {
      for (const forged of [
        "localhost",
        "127.0.0.1",
        "anything.omni-aura.workers.dev",
        "pr-77-platform.heyditto.ai",
        "pr-77-admin.heyditto.ai",
      ]) {
        expect(previewConnectSources(requestFor(production, forged), "platform")).toEqual([]);
        expect(previewConnectSources(requestFor(production, forged), "admin")).toEqual([]);
      }
    }
  });

  // Same rule for the single-origin helper, which feeds the same header in.
  it("ignores a forwarded preview host on production in previewAPIConnectSource", () => {
    expect(
      previewAPIConnectSource(requestFor("admin.heyditto.ai", "pr-77-admin.heyditto.ai"), "admin"),
    ).toBeNull();
    expect(previewAPIConnectSource(requestFor("pr-77-admin.heyditto.ai"), "admin")).toBe(
      "https://pr-77-api.heyditto.ai",
    );
  });

  // An unrelated internal hostname is not a preview either, so it cannot be used
  // as a staging post to reach the header path.
  it("refuses a non-preview request host even with a preview header", () => {
    expect(
      previewConnectSources(requestFor("internal.example", "pr-77-admin.heyditto.ai"), "admin"),
    ).toEqual([]);
  });
});
