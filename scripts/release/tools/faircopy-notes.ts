/** Execute the pinned CLI from a trusted, isolated install, never the agent checkout. */
import { spawnSync } from "node:child_process"
import {
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const tools = dirname(fileURLToPath(import.meta.url))
export function notesProse(value: unknown): string {
  const notes = value as {
    sections: {
      title: string
      features: { title: string; description: string }[]
    }[]
  }
  const lines = notes.sections.flatMap((section) => [
    section.title,
    ...section.features.flatMap((feature) => [
      feature.title,
      feature.description,
    ]),
  ])
  if (
    !lines.length ||
    lines.some((line) => typeof line !== "string" || !line.trim())
  )
    throw new Error("Missing note prose")
  return lines.map((line) => line.replace(/\s+/g, " ").trim()).join("\n") + "\n"
}

export function faircopyNotes(files: string[]): {
  status: number
  output: string
} {
  if (!files.length) throw new Error("No release notes selected for Faircopy")
  const scratch = mkdtempSync(join(tools, "faircopy-"))
  try {
    const prose = files.map((file, i) => {
      if (!lstatSync(file).isFile())
        throw new Error("Release notes must be regular files")
      const target = join(scratch, `${i}.txt`)
      writeFileSync(target, notesProse(JSON.parse(readFileSync(file, "utf8"))))
      return target
    })
    const result = spawnSync(
      process.env.RELEASE_BUN_BIN ?? process.execPath,
      [
        join(tools, "node_modules/@faircopy/cli/dist/cli.js"),
        "lint",
        ...prose,
        "--config",
        join(tools, "faircopy.config.ts"),
        "--format",
        "agent-compact",
      ],
      {
        cwd: tools,
        // No Router/GitHub keys, Node/Bun preload flags, or checkout config.
        env: { PATH: process.env.PATH, HOME: scratch, NO_COLOR: "1" },
        encoding: "utf8",
        timeout: 60_000,
        maxBuffer: 2 * 1024 * 1024,
      }
    )
    const output =
      files.map((file, i) => `${i}.txt = ${file}`).join("\n") +
      "\n" +
      (result.stdout ?? "") +
      (result.stderr ?? "") +
      (result.error ? `\nFaircopy process failed: ${result.error.message}` : "")
    return { status: result.error ? 2 : (result.status ?? 2), output }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const result = faircopyNotes(process.argv.slice(2))
  console.log(result.output)
  process.exitCode = result.status
}
