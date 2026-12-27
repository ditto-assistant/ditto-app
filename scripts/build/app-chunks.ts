import { join } from "node:path"

/**
 * Which modules the main app shares with the slim onboarding shell.
 *
 * FullApp's static dependencies are ~340 files when left alone, most of them
 * tiny: they compress badly, cost a request and a cache read each, and are
 * parsed one by one on every start. One file is much faster to start from. But
 * the pages OnboardingApp opens (/mcp, /connect/...) share many of those
 * modules, and would then download the whole app to reach them. So what both
 * sides need goes in a file of its own.
 */

interface ChunkingContext {
  getModuleInfo(id: string): {
    importedIds: readonly string[]
    dynamicallyImportedIds: readonly string[]
  } | null
}

/** Everything `roots` import statically, themselves included. */
function staticClosure(
  roots: readonly string[],
  context: ChunkingContext
): Set<string> {
  const seen = new Set<string>()
  const queue = [...roots]
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (seen.has(id)) continue
    seen.add(id)
    queue.push(...(context.getModuleInfo(id)?.importedIds ?? []))
  }
  return seen
}

/**
 * Names the chunk for modules needed both by FullApp and by OnboardingApp or a
 * page it opens. Other modules get no name and are left to later groups.
 */
export function sharedAppChunk(srcDir: string) {
  let shared: Set<string> | undefined
  const findShared = (context: ChunkingContext) => {
    const onboarding = join(srcDir, "OnboardingApp.tsx")
    const pages = context.getModuleInfo(onboarding)?.dynamicallyImportedIds
    if (!pages) throw new Error(`${onboarding} is not in the bundle`)
    const used = staticClosure([onboarding, ...pages], context)
    return staticClosure([join(srcDir, "FullApp.tsx")], context).intersection(
      used
    )
  }
  return (id: string, context: ChunkingContext): string | null =>
    (shared ??= findShared(context)).has(id) ? "app-shared" : null
}
