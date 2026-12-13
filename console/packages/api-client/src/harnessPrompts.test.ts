import { describe, expect, it } from "vitest";
import {
  effectivePrompt,
  readPromptPolicy,
  writePromptPolicy,
  readSpeculativeOverride,
  writeSpeculativeOverride,
  type EndpointPromptPolicy,
} from "./harnessPrompts";

const BASELINE = "You are a coding agent running in the Codex CLI.";

describe("readPromptPolicy", () => {
  it("reports an unconfigured endpoint as running on the baseline", () => {
    const policy = readPromptPolicy(undefined, "codex");
    expect(policy.prompt).toBeNull();
    expect(policy.mode).toBe("replace");
    expect(policy.autoUpdate).toBe(true);
  });

  // A missing prompt means "run on the baseline"; an empty string means "send
  // no system prompt at all". Collapsing them would make reset and clear the
  // same button.
  it("keeps an explicit empty prompt distinct from an absent one", () => {
    expect(readPromptPolicy({ codex_system_prompt: "" }, "codex").prompt).toBe("");
    expect(readPromptPolicy({}, "codex").prompt).toBeNull();
  });

  it("reads mode, auto-update and the pinned version", () => {
    const policy = readPromptPolicy(
      {
        claude_system_prompt: "House rules.",
        claude_prompt_mode: "append",
        claude_prompt_autoupdate: false,
        claude_prompt_version: "2.1.267",
      },
      "claude",
    );
    expect(policy).toMatchObject({
      prompt: "House rules.",
      mode: "append",
      autoUpdate: false,
      pinnedVersion: "2.1.267",
    });
  });

  it("reads each harness independently", () => {
    const options = { codex_system_prompt: "C", claude_system_prompt: "L" };
    expect(readPromptPolicy(options, "codex").prompt).toBe("C");
    expect(readPromptPolicy(options, "claude").prompt).toBe("L");
  });
});

describe("writePromptPolicy", () => {
  const base: EndpointPromptPolicy = {
    harness: "codex",
    prompt: "House rules.",
    mode: "append",
    autoUpdate: true,
    pinnedVersion: "",
  };

  // providerOptions is one bag shared with real provider settings, and a PATCH
  // replaces it wholesale — dropping `reasoning` here would change how the
  // endpoint routes.
  it("preserves keys the editor does not own", () => {
    const next = writePromptPolicy({ reasoning: { effort: "high" }, codex_models: true }, base);
    expect(next.reasoning).toEqual({ effort: "high" });
    expect(next.codex_models).toBe(true);
    expect(next.codex_system_prompt).toBe("House rules.");
    expect(next.codex_prompt_mode).toBe("append");
  });

  it("clears the mode alongside the prompt on reset", () => {
    const next = writePromptPolicy(
      { codex_system_prompt: "old", codex_prompt_mode: "append", codex_models: true },
      { ...base, prompt: null },
    );
    expect(next).toEqual({ codex_models: true });
  });

  it("writes an explicit empty prompt rather than removing it", () => {
    const next = writePromptPolicy({}, { ...base, prompt: "", mode: "replace" });
    expect(next.codex_system_prompt).toBe("");
    expect(next.codex_prompt_mode).toBe("replace");
  });

  it("only records auto-update when it is off", () => {
    expect(writePromptPolicy({}, base).codex_prompt_autoupdate).toBeUndefined();
    expect(writePromptPolicy({}, { ...base, autoUpdate: false }).codex_prompt_autoupdate).toBe(
      false,
    );
  });

  it("round-trips through read", () => {
    const written = writePromptPolicy({}, { ...base, autoUpdate: false });
    expect(readPromptPolicy(written, "codex")).toMatchObject({
      prompt: "House rules.",
      mode: "append",
      autoUpdate: false,
    });
  });
});

describe("effectivePrompt", () => {
  const base: EndpointPromptPolicy = {
    harness: "codex",
    prompt: null,
    mode: "replace",
    autoUpdate: true,
    pinnedVersion: "",
  };

  it("is the baseline when the endpoint configured nothing", () => {
    expect(effectivePrompt(base, BASELINE)).toBe(BASELINE);
  });

  it("is the endpoint's text alone in replace mode", () => {
    expect(effectivePrompt({ ...base, prompt: "Only this." }, BASELINE)).toBe("Only this.");
  });

  it("stacks the baseline and the endpoint's text in append mode", () => {
    expect(effectivePrompt({ ...base, prompt: "House rules.", mode: "append" }, BASELINE)).toBe(
      `${BASELINE}\n\nHouse rules.`,
    );
  });

  it("is empty when an endpoint deliberately sends no prompt", () => {
    expect(effectivePrompt({ ...base, prompt: "" }, BASELINE)).toBe("");
  });

  it("is the baseline when append has nothing to add", () => {
    expect(effectivePrompt({ ...base, prompt: "   ", mode: "append" }, BASELINE)).toBe(BASELINE);
  });
});

// The gateway still honours the pre-rename key (inference.PromptPolicyFor falls
// back to it, ApplyPromptPolicy deletes it on reset). A console that ignored it
// told the operator an endpoint ran on the stock prompt while the gateway was
// sending the legacy text, and its Reset left that text in place.
describe("the legacy codex_base_instructions alias", () => {
  it("is read as the endpoint's prompt when the canonical key is absent", () => {
    const policy = readPromptPolicy({ codex_base_instructions: "legacy text" }, "codex");
    expect(policy.prompt).toBe("legacy text");
  });

  it("loses to the canonical key when both are present", () => {
    const policy = readPromptPolicy(
      { codex_base_instructions: "legacy text", codex_system_prompt: "current" },
      "codex",
    );
    expect(policy.prompt).toBe("current");
  });

  it("is not read for claude, which never had the alias", () => {
    expect(readPromptPolicy({ codex_base_instructions: "x" }, "claude").prompt).toBeNull();
  });

  it("is removed by a reset, so the gateway cannot fall back to it", () => {
    const next = writePromptPolicy(
      { codex_base_instructions: "legacy text", reasoning: "high" },
      { harness: "codex", prompt: null, mode: "replace", autoUpdate: true, pinnedVersion: "" },
    );
    expect(next.codex_base_instructions).toBeUndefined();
    expect(next.reasoning).toBe("high");
  });

  it("is removed when a new prompt is written, leaving one source of truth", () => {
    const next = writePromptPolicy(
      { codex_base_instructions: "legacy text" },
      { harness: "codex", prompt: "new", mode: "replace", autoUpdate: true, pinnedVersion: "" },
    );
    expect(next.codex_base_instructions).toBeUndefined();
    expect(next.codex_system_prompt).toBe("new");
  });
});

describe("speculative override", () => {
  it("reads inherit when no override is set", () => {
    expect(readSpeculativeOverride(undefined, "claude")).toBe("inherit");
    expect(readSpeculativeOverride({ claude_system_prompt: "x" }, "claude")).toBe("inherit");
  });

  it("reads a stored per-harness override", () => {
    const opts = { claude_speculative_compaction: "off", codex_speculative_compaction: "auto" };
    expect(readSpeculativeOverride(opts, "claude")).toBe("off");
    expect(readSpeculativeOverride(opts, "codex")).toBe("auto");
  });

  it("ignores an unknown value", () => {
    expect(readSpeculativeOverride({ claude_speculative_compaction: "bogus" }, "claude")).toBe(
      "inherit",
    );
  });

  it("writes an override without touching other keys", () => {
    const next = writeSpeculativeOverride({ reasoning: "high" }, "claude", "snapshot");
    expect(next.claude_speculative_compaction).toBe("snapshot");
    expect(next.reasoning).toBe("high");
  });

  it("clears the override on inherit so the endpoint setting applies", () => {
    const next = writeSpeculativeOverride(
      { claude_speculative_compaction: "off", codex_speculative_compaction: "auto" },
      "claude",
      "inherit",
    );
    expect(next.claude_speculative_compaction).toBeUndefined();
    expect(next.codex_speculative_compaction).toBe("auto");
  });
});
