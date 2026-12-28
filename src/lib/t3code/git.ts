// Ported from T3 Code (https://github.com/pingdotgg/t3code), MIT License,
// Copyright (c) 2026 T3 Tools Inc. See ./LICENSE and ./UPSTREAM.json.
//
// Verbatim extracts of packages/shared/src/path.ts (foldLatinDiacritics) and
// packages/shared/src/git.ts (worktree branch naming), with the Effect and
// @t3tools/contracts imports replaced by local copies of BranchNamingMode and
// BranchNamingOptions (packages/contracts/src/settings.ts).
// .github/workflows/sync-t3code.yml checks these sources weekly and opens a
// pull request when upstream changes them. Keep edits here minimal so the
// upstream diff applies cleanly.

export type BranchNamingMode = "static" | "semantic" | "custom"

export interface BranchNamingOptions {
  mode: BranchNamingMode
  prefix: string
  instructions: string
}

// --- upstream: packages/shared/src/path.ts ---
const LATIN_FOLDS: Record<string, string> = {
  Ŀ: "L",
  ŀ: "l",
  ŉ: "n",
  Đ: "D",
  đ: "d",
  Ð: "D",
  ð: "d",
  ß: "ss",
  ẞ: "SS",
  Ł: "L",
  ł: "l",
  Ø: "O",
  ø: "o",
  Æ: "AE",
  æ: "ae",
  Œ: "OE",
  œ: "oe",
  Þ: "TH",
  þ: "th",
  Ħ: "H",
  ħ: "h",
  ı: "i",
  ĸ: "q",
  Ŋ: "N",
  ŋ: "n",
  Ŧ: "T",
  ŧ: "t",
};
const LATIN_FOLD_PATTERN = new RegExp(`[${Object.keys(LATIN_FOLDS).join("")}]`, "g");

/** Folds accented Latin letters to ASCII ("tìm" -> "tim"); other scripts pass through. */
export function foldLatinDiacritics(text: string): string {
  if (!/[^\x00-\x7f]/.test(text)) return text;
  return text
    .replace(LATIN_FOLD_PATTERN, (letter) => LATIN_FOLDS[letter] ?? letter)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
}

// --- upstream: packages/shared/src/git.ts ---
export const WORKTREE_BRANCH_PREFIX = "t3";
const TEMP_WORKTREE_HEX_TOKEN = "[0-9a-f]{8}";
const TEMP_WORKTREE_UUID_V4_TOKEN =
  "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const TEMP_WORKTREE_BRANCH_PATTERN = new RegExp(
  `^(?:${WORKTREE_BRANCH_PREFIX}[-/]${TEMP_WORKTREE_HEX_TOKEN}|t3code(?:[-/]${TEMP_WORKTREE_HEX_TOKEN}|\\/${TEMP_WORKTREE_UUID_V4_TOKEN}))$`,
);

// Fork pull request checkouts are found again by this name, so changing the mapping orphans existing ones.
export function sanitizeBranchFragment(raw: string): string {
  const normalized = foldLatinDiacritics(raw).trim().toLowerCase().replace(/['"`]/g, "");

  const branchFragment = normalized
    .replace(/[^a-z0-9/_-]+/g, "-")
    .replace(/\/+/g, "/")
    .replace(/-+/g, "-")
    // Anchoring on the preceding character keeps long inner separator runs linear.
    .replace(/^[/_-]+|([^/_-])[/_-]+$/g, "$1")
    .slice(0, 64)
    .replace(/[./_-]+$/g, "");

  return branchFragment.length > 0 ? branchFragment : "update";
}

export function formatGeneratedBranchName(raw: string, naming?: BranchNamingOptions): string {
  if (naming?.mode === "custom") return raw.trim();
  const branch = sanitizeBranchFragment(raw.replace(/[‘’]/g, ""));
  if (naming?.mode !== "static") return branch;
  const prefix = naming.prefix
    .split("/")
    .map((part) =>
      foldLatinDiacritics(part)
        .replace(/[^a-zA-Z0-9_-]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, ""),
    )
    .filter(Boolean)
    .join("/");
  return prefix ? `${prefix}/${branch}` : branch;
}

const BRANCH_FROM_TITLE_MAX_LENGTH = 40;

/** Names a branch after a title, cut after a whole word. Null when the title has letters that the name would lose. */
export function branchNameFromTitle(title: string): string | null {
  const letters = foldLatinDiacritics(title).toLowerCase().match(/\p{L}/gu);
  if (!letters?.every((letter) => /[a-z]/.test(letter))) return null;
  const name = formatGeneratedBranchName(title).replaceAll("/", "-");
  if (name.length <= BRANCH_FROM_TITLE_MAX_LENGTH) return name;
  return name
    .slice(0, BRANCH_FROM_TITLE_MAX_LENGTH + 1)
    .replace(/-[^-]*$/, "")
    .slice(0, BRANCH_FROM_TITLE_MAX_LENGTH);
}

export function sanitizeFeatureBranchName(raw: string): string {
  const sanitized = formatGeneratedBranchName(raw);
  return sanitized.includes("/") ? sanitized : `feature/${sanitized}`;
}

const AUTO_FEATURE_BRANCH_FALLBACK = "feature/update";

// `base-N` is taken by any ref nested under it, so index those parents once instead of rescanning per suffix.
function nestedRefParentsUnder(refNames: ReadonlySet<string>, base: string): Set<string> {
  const parents = new Set<string>();
  for (const refName of refNames) {
    if (!refName.startsWith(base)) continue;
    const slash = refName.indexOf("/", base.length);
    if (slash !== -1) parents.add(refName.slice(0, slash));
  }
  return parents;
}

export function resolveBranchNameSuffix(
  existingRefs: ReadonlySet<string>,
  base: string,
  isLeaf = true,
): string {
  const nestedParents = isLeaf ? nestedRefParentsUnder(existingRefs, base) : undefined;
  let candidate = base;
  for (let suffix = 2; existingRefs.has(candidate) || nestedParents?.has(candidate); suffix++) {
    candidate = `${base}-${suffix}`;
  }
  return candidate;
}

export function resolveAutoFeatureBranchName(
  existingBranchNames: readonly string[],
  preferredBranch?: string,
): string {
  const preferred = preferredBranch?.trim();
  const resolvedBase = sanitizeFeatureBranchName(
    preferred && preferred.length > 0 ? preferred : AUTO_FEATURE_BRANCH_FALLBACK,
  );
  const existingRefs = new Set(existingBranchNames.map((refName) => refName.toLowerCase()));
  const parts = resolvedBase.split("/");
  let resolved = "";

  for (const [index, part] of parts.entries()) {
    const base = resolved ? `${resolved}/${part}` : part;
    resolved = resolveBranchNameSuffix(existingRefs, base, index === parts.length - 1);
  }

  return resolved;
}

// A remote name can itself contain slashes; the known remote name beats guessing at the first one.
export function deriveLocalBranchNameFromRemoteRef(
  branchName: string,
  remoteName?: string,
): string {
  if (remoteName && branchName.startsWith(`${remoteName}/`)) {
    return branchName.slice(remoteName.length + 1);
  }
  const firstSeparatorIndex = branchName.indexOf("/");
  if (firstSeparatorIndex <= 0 || firstSeparatorIndex === branchName.length - 1) {
    return branchName;
  }
  return branchName.slice(firstSeparatorIndex + 1);
}

export function buildTemporaryWorktreeBranchName(
  randomHex: (byteLength: number) => string,
): string {
  const token = randomHex(4)
    .toLowerCase()
    .replace(/[^0-9a-f]/g, "")
    .slice(0, 8);
  return `${WORKTREE_BRANCH_PREFIX}/${token}`;
}

/** Flatten temporary t3/<hex> refs because an existing t3 branch blocks nested refs. */
export function flattenTemporaryWorktreeBranchName(refName: string): string {
  const normalized = refName.trim().toLowerCase();
  const tokenStart = normalized.search(/[-/]/) + 1;
  const token = normalized.slice(tokenStart, tokenStart + 8);
  return `${WORKTREE_BRANCH_PREFIX}-${token}`;
}

export function isTemporaryWorktreeBranch(refName: string): boolean {
  return TEMP_WORKTREE_BRANCH_PATTERN.test(refName.trim().toLowerCase());
}
