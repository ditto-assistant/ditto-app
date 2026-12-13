/**
 * The mock's coding-agent prompt history.
 *
 * A real SHA-256 hash chain rather than canned rows, because the studio's
 * central claim is that the history verifies — and a fixture that always
 * answered "verified" would hide the one bug that matters most there.
 *
 * It lives apart from server.ts so a test can bind to the REAL hashing without
 * booting Bun.serve. A test that reimplements the digest proves only that the
 * copy agrees with itself, which is exactly the failure mode this chain has:
 * append and verify share a function, so drift stays self-consistent and stays
 * invisible.
 */
import type { Json } from "./fixtures";

export const PROMPT_HARNESSES = ["codex", "claude"] as const;
export type PromptHarness = (typeof PROMPT_HARNESSES)[number];

export const PROMPT_BASELINES: Record<
  PromptHarness,
  { version: string; source: string; prompt: string }
> = {
  codex: {
    version: "0.154.0",
    source: "openai/codex (Apache-2.0), synced daily from the release tag",
    prompt: [
      "You are Codex, based on GPT-5. You are running as a coding agent in the Codex CLI.",
      "",
      "## General",
      "- Prefer `rg` over `grep`; it respects .gitignore and is much faster.",
      "- Read enough of a file to be sure of your change before editing it.",
      "- Never add copyright or license headers unless asked.",
      "",
      "## Editing constraints",
      "- Default to ASCII when editing or creating files.",
      "- Add code comments sparingly, and only where they carry real signal.",
      "- You may be in a dirty git worktree. Never revert changes you did not make.",
      "",
      "## Presenting your work",
      "- Write for a reader scanning a terminal, not reading a report.",
      "- Reference files as path:line so the reader can click through.",
      "- Do not dump large files into your final answer.",
    ].join("\n"),
  },
  claude: {
    version: "2.1.267",
    source: "captured from the installed Claude Code CLI, synced daily",
    prompt: [
      "You are Claude Code, Anthropic's official CLI for Claude.",
      "",
      "You are an interactive CLI tool that helps users with software engineering tasks.",
      "",
      "# Tone and style",
      "- Be concise, direct, and to the point.",
      "- Answer in fewer than 4 lines unless the user asks for detail.",
      "- Avoid preamble and postamble; do not explain what you are about to do.",
      "",
      "# Following conventions",
      "- Understand a file's conventions before editing it.",
      "- Never assume a library is available; check the codebase first.",
      "- Do not add comments unless asked or the code is genuinely subtle.",
    ].join("\n"),
  },
};

export const PROMPT_GENESIS = "0".repeat(64);

export type PromptRevision = {
  seq: number;
  recordedAt: string;
  harness: string;
  prompt: string | null;
  mode: string;
  baselineVersion: string;
  actorUid: string;
  source: string;
  revertedFromSeq?: number;
  prevHash: string;
  entryHash: string;
};

/**
 * The timestamp form the digest covers: fixed-width microseconds, matching
 * promptrevisions.storageTimeLayout. toISOString() gives three fractional
 * digits; the backend hashes six.
 */
export function promptStorageTime(at: Date) {
  return at.toISOString().replace("Z", "000Z");
}

/**
 * One append at a time per chain, which is what the backend gets from
 * pg_advisory_xact_lock. Without it, two concurrent PATCHes read the same head
 * across the digest's await and fork the chain — and the panel then reports
 * "History does not verify" on a chain nothing tampered with.
 */
export const promptChainLocks = new Map<string, Promise<unknown>>();

export function withPromptChainLock<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = promptChainLocks.get(key) ?? Promise.resolve();
  const next = previous.then(run, run);
  promptChainLocks.set(
    key,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

/** Sorted-key JSON over the revision's own contents, mirroring the backend. */
export async function promptEntryHash(
  endpointId: string,
  rev: PromptRevision,
  prevHash: string,
): Promise<string> {
  const doc: Record<string, unknown> = {
    actor_uid: rev.actorUid,
    baseline_version: rev.baselineVersion,
    endpoint_id: endpointId,
    harness: rev.harness,
    mode: rev.mode,
    prev_hash: prevHash,
    prompt: rev.prompt,
    recorded_at: rev.recordedAt,
    reverted_from_seq: rev.revertedFromSeq ?? null,
    source: rev.source,
  };
  const canonical = JSON.stringify(doc, Object.keys(doc).sort());
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * The stored policy for one harness. A missing key means "runs on the vendored
 * baseline", which is not the same as an empty string — that means the agent
 * gets no system prompt at all.
 */
/**
 * Mirrors inference.PromptPolicyFor, including the pre-rename Codex key.
 *
 * The gateway still falls back to `codex_base_instructions`, so a mock that
 * ignored it would record a legacy endpoint's history differently from the
 * backend — and simulator QA would sign off on behaviour production does not
 * have. That divergence class has burned this repo before.
 */
export function promptPolicyOf(options: unknown, harness: PromptHarness) {
  const bag = (options ?? {}) as Record<string, unknown>;
  const canonical = bag[`${harness}_system_prompt`];
  const raw =
    typeof canonical === "string" || harness !== "codex" ? canonical : bag.codex_base_instructions;
  const mode = bag[`${harness}_prompt_mode`];
  return {
    prompt: typeof raw === "string" ? raw : null,
    mode: mode === "append" ? "append" : "replace",
  };
}

export function samePromptPolicy(
  a: { prompt: string | null; mode: string },
  b: { prompt: string | null; mode: string },
) {
  if (a.prompt === null && b.prompt === null) return true;
  if (a.prompt === null || b.prompt === null) return false;
  return a.prompt === b.prompt && a.mode === b.mode;
}

/**
 * The next sequence number, global across every chain in THIS scenario.
 *
 * seq is a BIGSERIAL in the real schema, so it is unique across endpoints and
 * harnesses — which is exactly why the backend scopes lookups by endpoint
 * rather than trusting the number. Deriving it from the scenario's own state
 * (rather than a module-level counter) keeps that semantic while letting a
 * rebuilt scenario start from 1 again, so QA runs are reproducible.
 */
export function nextPromptSeq(chains: Record<string, Json[]>) {
  let highest = 0;
  for (const chain of Object.values(chains))
    for (const rev of chain as unknown as PromptRevision[])
      if (rev.seq > highest) highest = rev.seq;
  return highest + 1;
}

export async function appendPromptRevision(
  chains: Record<string, Json[]>,
  endpointId: string,
  harness: PromptHarness,
  policy: { prompt: string | null; mode: string },
  actorUid: string,
  source: string,
  revertedFromSeq?: number,
) {
  const key = `${endpointId}:${harness}`;
  const chain = (chains[key] ??= []) as unknown as PromptRevision[];
  // Allocation scans all chains, so hold the simulator lock through the digest and append.
  return withPromptChainLock("prompt-sequence", async () => {
    const rev: PromptRevision = {
      seq: nextPromptSeq(chains),
      recordedAt: promptStorageTime(new Date()),
      harness,
      prompt: policy.prompt,
      mode: policy.mode,
      baselineVersion: PROMPT_BASELINES[harness].version,
      actorUid,
      source,
      revertedFromSeq,
      prevHash: chain.at(-1)?.entryHash ?? PROMPT_GENESIS,
      entryHash: "",
    };
    rev.entryHash = await promptEntryHash(endpointId, rev, rev.prevHash);
    chain.push(rev);
    return rev;
  });
}

/** Records a revision for each harness whose policy the write actually changed. */
export async function recordPromptChanges(
  chains: Record<string, Json[]>,
  endpointId: string,
  before: unknown,
  after: unknown,
  actorUid: string,
  source: string,
) {
  for (const harness of PROMPT_HARNESSES) {
    const was = promptPolicyOf(before, harness);
    const now = promptPolicyOf(after, harness);
    if (samePromptPolicy(was, now)) continue;
    await appendPromptRevision(chains, endpointId, harness, now, actorUid, source);
  }
}

export async function verifyPromptChain(endpointId: string, chain: PromptRevision[]) {
  let expected = PROMPT_GENESIS;
  for (const rev of chain) {
    if (rev.prevHash !== expected) {
      return {
        verified: false,
        brokenAt: rev.seq,
        brokenReason: "prev_hash does not match the previous revision.",
      };
    }
    if ((await promptEntryHash(endpointId, rev, rev.prevHash)) !== rev.entryHash) {
      return {
        verified: false,
        brokenAt: rev.seq,
        brokenReason: "entry_hash does not match the revision's contents.",
      };
    }
    expected = rev.entryHash;
  }
  return { verified: true };
}
