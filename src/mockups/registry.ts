import type { MockupSet } from "./define"

/** One discovered set. `tmp/` sets are gitignored scratch. */
export type RegisteredSet = {
  slug: string
  scratch: boolean
  load: () => Promise<MockupSet>
}

const committed = import.meta.glob<{ default: MockupSet }>("./sets/*/index.tsx")
const scratch = import.meta.glob<{ default: MockupSet }>("./tmp/*/index.tsx")

const slugOf = (path: string) => path.split("/").at(-2) ?? path

const toEntries = (
  modules: Record<string, () => Promise<{ default: MockupSet }>>,
  isScratch: boolean
): RegisteredSet[] =>
  Object.entries(modules).map(([path, load]) => ({
    slug: slugOf(path),
    scratch: isScratch,
    load: async () => (await load()).default,
  }))

export const mockupSets: RegisteredSet[] = [
  ...toEntries(committed, false),
  ...toEntries(scratch, true),
].sort((a, b) => a.slug.localeCompare(b.slug))

/** `/mockups/<set>/<version>` → its parts; anything else is the index. */
export function parseMockupPath(pathname: string): {
  set?: string
  version?: string
} {
  const [root, set, version] = pathname.split("/").filter(Boolean)
  if (root !== "mockups") return {}
  return { set, version }
}

export const mockupPath = (set?: string, version?: string) =>
  ["/mockups", set, version].filter(Boolean).join("/")
