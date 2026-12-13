import { describe, expect, it } from "vitest";

/**
 * The mock's prompt history computes real SHA-256 chain entries so the studio's
 * "the whole chain replays cleanly" badge means something in the simulator.
 *
 * That is only true if the mock hashes what the BACKEND hashes. If the two
 * canonical forms drift, the mock still verifies against itself — every chain
 * it built is internally consistent — so `verified: true` would be a fixture
 * asserting its own correctness, and QA would sign off on a badge that proves
 * nothing about production.
 *
 * The digest below was produced by the Go implementation
 * (promptrevisions.EntryHash) over the same revision, and is pinned there too
 * (TestCanonicalPreimageMatchesAnIndependentImplementation). Either side
 * changing its wire format breaks both tests, which is the point.
 */
const GOLDEN_DIGEST = "da5ae49b2e9ff84f2cd1fa6e5a2078ec711f52592c1af84dae6e260ea9924632";

import {
  appendPromptRevision,
  promptEntryHash,
  promptPolicyOf,
  promptStorageTime,
  verifyPromptChain,
} from "./promptChain";

describe("the mock's prompt-revision hash chain", () => {
  it("produces the same digest as the Go backend", async () => {
    // Hashed through the mock's OWN promptEntryHash, not a copy of it. A local
    // reimplementation would keep passing while server.ts drifted — and because
    // the mock both appends and verifies with the same function, the drift
    // would stay invisible: every chain it built would remain self-consistent
    // and the panel would go on saying "the whole chain replays cleanly".
    //
    // The prompt carries the characters most likely to expose an escaping
    // difference between encoders: angle brackets, an ampersand, a double
    // quote and a newline.
    const digest = await promptEntryHash(
      "endpoint-1",
      {
        seq: 1,
        recordedAt: promptStorageTime(new Date("2026-09-10T17:04:05.123Z")),
        harness: "codex",
        prompt: 'House <rules> & "quotes"\nsecond line',
        mode: "replace",
        baselineVersion: "0.154.0",
        actorUid: "uid-pat",
        source: "console",
        prevHash: "0".repeat(64),
        entryHash: "",
      },
      "0".repeat(64),
    );
    expect(digest).toBe(GOLDEN_DIGEST);
  });

  // Go's timestamp layout is fixed-width to six fractional digits precisely so
  // another language can reproduce it. toISOString() gives three, so the mock
  // has to pad — and a change to either side must fail here rather than in a
  // QA session six weeks later.
  it("formats timestamps to fixed-width microseconds", () => {
    const at = (iso: string) => promptStorageTime(new Date(iso));
    expect(at("2026-09-10T17:04:05.000Z")).toBe("2026-09-10T17:04:05.000000Z");
    expect(at("2026-09-10T17:04:05.100Z")).toBe("2026-09-10T17:04:05.100000Z");
    expect(at("2026-09-10T17:04:05.123Z")).toBe("2026-09-10T17:04:05.123000Z");
  });

  // A nil prompt is "reset to the vendored baseline"; an empty string is "run
  // with no system prompt". They must not hash alike, or undo cannot tell which
  // one it is restoring.
  it("hashes a reset differently from a cleared prompt", async () => {
    const base = {
      seq: 1,
      recordedAt: promptStorageTime(new Date("2026-09-10T17:04:05.000Z")),
      harness: "codex",
      mode: "replace",
      baselineVersion: "0.154.0",
      actorUid: "uid-pat",
      source: "console",
      prevHash: "0".repeat(64),
      entryHash: "",
    };
    const genesis = "0".repeat(64);
    const reset = await promptEntryHash("e1", { ...base, prompt: null }, genesis);
    const cleared = await promptEntryHash("e1", { ...base, prompt: "" }, genesis);
    expect(reset).not.toBe(cleared);
  });
});

// The gateway falls back to the pre-rename Codex key, so the mock must too —
// otherwise the simulator records a legacy endpoint's history differently from
// production and QA signs off on behaviour that does not exist there.
describe("the mock's policy reader", () => {
  it("mirrors the backend's legacy codex_base_instructions fallback", () => {
    expect(promptPolicyOf({ codex_base_instructions: "legacy" }, "codex").prompt).toBe("legacy");
    expect(
      promptPolicyOf({ codex_base_instructions: "legacy", codex_system_prompt: "current" }, "codex")
        .prompt,
    ).toBe("current");
    expect(promptPolicyOf({ codex_base_instructions: "legacy" }, "claude").prompt).toBeNull();
  });
});

// Two simulator tabs, or `bun run qa`, can append to one chain at once. Without
// serialisation both read the same head across the digest's await, take the
// same seq and prevHash, and the panel then reports "History does not verify"
// on a chain nothing tampered with — a false alarm on its single most
// important claim.
it("assigns unique sequence numbers across concurrent chains", async () => {
  const chains: Record<string, unknown[]> = {};
  const revisions = await Promise.all(
    ["one", "two"].map((id) =>
      appendPromptRevision(
        chains,
        id,
        "codex",
        { prompt: "test", mode: "replace" },
        "uid-pat",
        "console",
      ),
    ),
  );
  expect(revisions.map((r) => r.seq)).toEqual([1, 2]);
});

describe("concurrent appends to one chain", () => {
  it("serialises, so the chain stays linked and verifiable", async () => {
    const chains: Record<string, unknown[]> = {};
    const endpoint = "e1";
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        appendPromptRevision(
          chains,
          endpoint,
          "codex",
          { prompt: `v${i}`, mode: "replace" },
          "uid-pat",
          "console",
        ),
      ),
    );
    const chain = chains[`${endpoint}:codex`] as unknown as Array<{
      seq: number;
      prevHash: string;
      entryHash: string;
    }>;
    expect(chain).toHaveLength(25);
    // Every seq distinct and ascending — impossible if two appends raced.
    expect(chain.map((r) => r.seq)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    // And every link points at its predecessor.
    for (let i = 1; i < chain.length; i++) {
      expect(chain[i]!.prevHash).toBe(chain[i - 1]!.entryHash);
    }
    const check = await verifyPromptChain(endpoint, chain as never);
    expect(check.verified).toBe(true);
  });
});
