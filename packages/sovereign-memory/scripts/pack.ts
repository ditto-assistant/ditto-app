/**
 * Build the package as plain JavaScript with types, and pack it as a file that
 * another project can install. It publishes nothing: the packed manifest stays
 * `private`, which npm refuses to publish.
 */
import { spawnSync } from "node:child_process"
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

const root = fileURLToPath(new URL("..", import.meta.url))
const out = `${root}build`
const manifest = JSON.parse(readFileSync(`${root}package.json`, "utf8"))
const run = (command: string, args: string[], cwd: string) => {
  const { status } = spawnSync(command, args, { cwd, stdio: "inherit" })
  if (status !== 0) process.exit(status ?? 1)
}

const entries = {
  index: "src/index.ts",
  vault: "src/vault.ts",
  "testing/server": "src/testing/server.ts",
  "testing/cli": "src/testing/cli.ts",
}
rmSync(out, { recursive: true, force: true })
mkdirSync(`${out}/example`, { recursive: true })
await build({
  absWorkingDir: root,
  entryPoints: entries,
  outdir: `${out}/dist`,
  bundle: true,
  splitting: true,
  format: "esm",
  target: "es2022",
  packages: "external",
  external: ["node:*"],
  define: { "import.meta.env": "{}" },
})
await build({
  absWorkingDir: root,
  entryPoints: ["example/main.ts"],
  outfile: `${out}/example/example.js`,
  alias: { "@heyditto/sovereign-memory": "./src/index.ts" },
  bundle: true,
  format: "esm",
  target: "es2022",
  define: { "import.meta.env": "{}" },
})
run("bunx", ["tsgo", "-p", "tsconfig.build.json"], root)
cpSync(`${root}example/index.html`, `${out}/example/index.html`)
cpSync(`${root}example/main.ts`, `${out}/example/main.ts`)
cpSync(`${root}README.md`, `${out}/README.md`)
cpSync(`${root}../../LICENSE`, `${out}/LICENSE`)
const cli = `${out}/dist/testing/cli.js`
writeFileSync(cli, `#!/usr/bin/env node\n${readFileSync(cli, "utf8")}`)

const entry = (name: string) => ({
  types: `./types/${name}.d.ts`,
  import: `./dist/${name}.js`,
})
writeFileSync(
  `${out}/package.json`,
  JSON.stringify(
    {
      name: manifest.name,
      version: manifest.version,
      private: true,
      description: manifest.description,
      license: manifest.license,
      type: "module",
      sideEffects: false,
      exports: {
        ".": entry("index"),
        "./vault": entry("vault"),
        "./testing/server": entry("testing/server"),
        "./package.json": "./package.json",
      },
      bin: { "sovereign-memory-test-relay": "./dist/testing/cli.js" },
      engines: { node: ">=22" },
      dependencies: manifest.dependencies,
    },
    null,
    2
  )
)
run("npm", ["pack", "--pack-destination", root], out)
