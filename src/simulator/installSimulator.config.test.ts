import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, it } from "vitest"

// DITTO-2490: FullApp used to import the simulator installers directly. Each
// returned early outside the simulator, but the static imports alone bundled
// ~300 KiB of mock API, fixtures and route tables into the production FullApp
// chunk, which every web and native user then downloaded and evaluated.

type AliasReport = {
  noopIndex: number
  atIndex: number
  replacement: string | null
}

function aliasReport(simulator: boolean): AliasReport {
  const configURL = pathToFileURL(resolve("vite.config.ts")).href
  // Execute the real config in its native runtime: isSimulator is read from
  // process.env when the module loads, so each case needs its own process.
  const script = `
    const { default: factory } = await import(${JSON.stringify(configURL)});
    const config = await factory({ command: "build", mode: ${JSON.stringify(simulator ? "simulator" : "production")} });
    const aliases = config.resolve.alias;
    const matches = (entry, id) => entry.find instanceof RegExp ? entry.find.test(id) : entry.find === id || id.startsWith(entry.find + "/");
    const noopIndex = aliases.findIndex((entry) => matches(entry, "@/simulator/installSimulator"));
    const atIndex = aliases.findIndex((entry) => entry.find === "@");
    console.log(JSON.stringify({ noopIndex, atIndex, replacement: noopIndex >= 0 ? aliases[noopIndex].replacement : null }));
  `
  const env: NodeJS.ProcessEnv = { ...process.env, VITE_PULSE_ENABLED: "false" }
  delete env.VITE_SIMULATOR
  if (simulator) env.VITE_SIMULATOR = "true"
  const stdout = execFileSync("bun", ["-e", script], {
    cwd: tmpdir(),
    env,
    encoding: "utf8",
  })
  return JSON.parse(stdout.trim().split("\n").pop()!) as AliasReport
}

describe("simulator installers stay out of non-simulator builds", () => {
  it("aliases the installer to the no-op before the broad @ alias", () => {
    const report = aliasReport(false)
    expect(report.noopIndex).toBeGreaterThanOrEqual(0)
    // resolve() yields backslashes on Windows; compare a POSIX-style path.
    expect(report.replacement?.replaceAll("\\", "/")).toMatch(
      /src\/simulator\/installSimulator\.noop\.ts$/
    )
    expect(report.noopIndex).toBeLessThan(report.atIndex)
  })

  it("keeps the real installer in simulator builds", () => {
    const report = aliasReport(true)
    // Only the broad @ alias may match, which resolves to the real module.
    expect(report.noopIndex).toBe(report.atIndex)
  })

  it("FullApp reaches the simulator only through the aliased entry point", () => {
    const source = readFileSync(resolve("src/FullApp.tsx"), "utf8")
    const simulatorImports = [
      ...source.matchAll(/from\s+["'](@\/simulator\/[^"']+)["']/g),
    ].map((match) => match[1])
    expect(simulatorImports).toEqual(["@/simulator/installSimulator"])
  })
})
