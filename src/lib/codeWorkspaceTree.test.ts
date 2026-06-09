import { describe, expect, it } from "vitest"

import {
  buildCodeWorkspaceTree,
  summarizeCodeWorkspaceDiffStats,
} from "./codeWorkspaceTree"

describe("summarizeCodeWorkspaceDiffStats", () => {
  it("sums only files with numeric additions/deletions", () => {
    const stat = summarizeCodeWorkspaceDiffStats([
      { path: "README.md", additions: 3, deletions: 1 },
      { path: "docs/notes.md" },
      { path: "src/index.ts", additions: 5, deletions: 2 },
    ])

    expect(stat).toEqual({ additions: 8, deletions: 3 })
  })
})

describe("buildCodeWorkspaceTree", () => {
  it("builds nested directory nodes with aggregated stats", () => {
    const tree = buildCodeWorkspaceTree([
      { path: "src/index.ts", additions: 2, deletions: 1 },
      { path: "src/components/Button.tsx", additions: 4, deletions: 2 },
      { path: "README.md", additions: 1, deletions: 0 },
    ])

    expect(tree).toEqual([
      {
        kind: "directory",
        name: "src",
        path: "src",
        stat: { additions: 6, deletions: 3 },
        children: [
          {
            kind: "directory",
            name: "components",
            path: "src/components",
            stat: { additions: 4, deletions: 2 },
            children: [
              {
                kind: "file",
                name: "Button.tsx",
                path: "src/components/Button.tsx",
                stat: { additions: 4, deletions: 2 },
              },
            ],
          },
          {
            kind: "file",
            name: "index.ts",
            path: "src/index.ts",
            stat: { additions: 2, deletions: 1 },
          },
        ],
      },
      {
        kind: "file",
        name: "README.md",
        path: "README.md",
        stat: { additions: 1, deletions: 0 },
      },
    ])
  })

  it("normalizes file paths with windows separators", () => {
    const tree = buildCodeWorkspaceTree([
      { path: "apps\\web\\src\\index.ts", additions: 2, deletions: 1 },
    ])

    expect(tree).toEqual([
      {
        kind: "directory",
        name: "apps/web/src",
        path: "apps/web/src",
        stat: { additions: 2, deletions: 1 },
        children: [
          {
            kind: "file",
            name: "index.ts",
            path: "apps/web/src/index.ts",
            stat: { additions: 2, deletions: 1 },
          },
        ],
      },
    ])
  })

  it("compacts single-directory chains and stops at branch points", () => {
    const tree = buildCodeWorkspaceTree([
      { path: "apps/server/src/index.ts", additions: 2, deletions: 1 },
      { path: "apps/server/main.ts", additions: 4, deletions: 0 },
    ])

    expect(tree).toEqual([
      {
        kind: "directory",
        name: "apps/server",
        path: "apps/server",
        stat: { additions: 6, deletions: 1 },
        children: [
          {
            kind: "directory",
            name: "src",
            path: "apps/server/src",
            stat: { additions: 2, deletions: 1 },
            children: [
              {
                kind: "file",
                name: "index.ts",
                path: "apps/server/src/index.ts",
                stat: { additions: 2, deletions: 1 },
              },
            ],
          },
          {
            kind: "file",
            name: "main.ts",
            path: "apps/server/main.ts",
            stat: { additions: 4, deletions: 0 },
          },
        ],
      },
    ])
  })
})
