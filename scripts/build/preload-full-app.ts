import type { Plugin } from "vite"
import { ONBOARDING_ENTRY } from "../../src/lib/onboardingEntry.ts"
import { appShellFiles, type BundleItem } from "./app-shell-chunks.ts"

/**
 * Starts downloading the main app while the boot bundle is still arriving.
 *
 * App.tsx imports FullApp or the slim onboarding shell once it knows the
 * address, so the browser used to learn about FullApp's files only after it
 * had downloaded and run the boot bundle: one full wait after another on every
 * visit without a cache. index.html is the same file for every address, so
 * plain <link> tags would also make /mcp and /connect pages download the whole
 * app. A few lines of script pick by address instead, as App.tsx does.
 */

/** What FullApp loads and index.html does not already ask for, in order. */
export function fullAppFiles(
  bundle: Record<string, BundleItem>,
  html: string
): string[] {
  return [...appShellFiles(bundle, [/[\\/]src[\\/]FullApp\.tsx$/])].filter(
    (file) => !html.includes(`/${file}"`)
  )
}

export function preloadScript(files: readonly string[]): string {
  // Low priority: these must not slow the boot bundle that paints first.
  return `if(!${ONBOARDING_ENTRY}.test(location.pathname))for(const f of ${JSON.stringify(files.join(" "))}.split(" ")){const l=document.createElement("link");if(f.endsWith(".css")){l.rel="preload";l.as="style"}else l.rel="modulepreload";l.crossOrigin="";l.fetchPriority="low";l.href="/"+f;document.head.append(l)}`
}

/**
 * Ahead of the bundle's own tags: a script placed after a stylesheet waits for
 * that stylesheet to finish.
 */
export function insertPreload(html: string, files: readonly string[]): string {
  // The page's own script mentions the tag in a comment; the real one has src.
  const entry = html.search(/<script type="module"[^>]* src=/)
  if (entry < 0) throw new Error("index.html has no module script")
  return `${html.slice(0, entry)}<script>${preloadScript(files)}</script>\n    ${html.slice(entry)}`
}

export const preloadFullAppPlugin = (): Plugin => ({
  name: "ditto:preload-full-app",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler(html, { bundle }) {
      if (!bundle) return
      const files = fullAppFiles(bundle as Record<string, BundleItem>, html)
      return insertPreload(html, files)
    },
  },
})
