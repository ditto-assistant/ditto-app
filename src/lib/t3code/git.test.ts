// Ported from T3 Code packages/shared/src/git.test.ts (MIT, (c) 2026 T3 Tools
// Inc.): the cases for the branch-naming functions in ./git.ts.
import { describe, expect, it } from "vitest"

import {
  formatGeneratedBranchName,
  isTemporaryWorktreeBranch,
  resolveAutoFeatureBranchName,
  sanitizeFeatureBranchName,
  WORKTREE_BRANCH_PREFIX,
} from "./git"

describe("isTemporaryWorktreeBranch", () => {
  it("matches generated temporary worktree refs", () => {
    expect(isTemporaryWorktreeBranch(`${WORKTREE_BRANCH_PREFIX}/deadbeef`)).toBe(true);
    expect(isTemporaryWorktreeBranch(` ${WORKTREE_BRANCH_PREFIX}/deadbeef `)).toBe(true);
    expect(isTemporaryWorktreeBranch(`${WORKTREE_BRANCH_PREFIX}/DEADBEEF`)).toBe(true);
  });

  it("rejects non-temporary refName names", () => {
    expect(isTemporaryWorktreeBranch(`${WORKTREE_BRANCH_PREFIX}/feature/demo`)).toBe(false);
    expect(isTemporaryWorktreeBranch("main")).toBe(false);
    expect(isTemporaryWorktreeBranch(`${WORKTREE_BRANCH_PREFIX}/deadbeef-extra`)).toBe(false);
  });
});

describe("sanitizeFeatureBranchName", () => {
  it("sanitizes an explicit namespace before preserving it", () => {
    expect(sanitizeFeatureBranchName(' "FIX//Calendar recruitment filter" ')).toBe(
      "fix/calendar-recruitment-filter",
    );
  });

  // regression: #15615 generated branch namespaces are preserved
  it.each([
    ["refine toolbar", "feature/refine-toolbar"],
    ["Don't lose the user’s draft", "feature/dont-lose-the-users-draft"],
  ])("keeps the fallback for unprefixed input %s", (input, expected) => {
    expect(sanitizeFeatureBranchName(input)).toBe(expected);
  });
});

describe("resolveAutoFeatureBranchName", () => {
  it("resolves case-insensitive collisions within the generated namespace", () => {
    expect(
      resolveAutoFeatureBranchName(
        ["FIX/refine-toolbar", "fix/refine-toolbar-2"],
        "fix/refine-toolbar",
      ),
    ).toBe("fix/refine-toolbar-3");
  });

  // regression: #15615 generated branch namespaces are preserved
  it.each([
    ["fix/name", ["fix"], "fix-2/name"],
    ["fix/name", ["fix/name/sub", "FIX/name-2/sub", "fix/name-3-extra/sub"], "fix/name-3"],
    ["fix/name", ["fix", "fix-2/name/sub"], "fix-2/name-2"],
  ])("resolves %s against namespace blockers %j", (preferredBranch, existingNames, expected) => {
    expect(resolveAutoFeatureBranchName(existingNames, preferredBranch)).toBe(expected);
  });
});

describe("formatGeneratedBranchName", () => {
  it.each([
    [" Team / Jules.lock/", "Team/Jules-lock/add-search"],
    ["Équipe/ışık", "Equipe/isik/add-search"],
  ])("normalizes invalid static prefix %s", (prefix, expected) => {
    expect(
      formatGeneratedBranchName("Add Search", { mode: "static", prefix, instructions: "" }),
    ).toBe(expected);
  });
  it("uses the model's semantic prefix without the stored static prefix", () => {
    expect(
      formatGeneratedBranchName("feat/Add Search", {
        mode: "semantic",
        prefix: "t3code",
        instructions: "",
      }),
    ).toBe("feat/add-search");
  });
});
