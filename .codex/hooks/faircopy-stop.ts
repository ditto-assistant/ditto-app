const input = await Bun.stdin.text()
const child = Bun.spawn(["bunx", "faircopy", "hook-stop"], {
  cwd: process.cwd(),
  stdin: "pipe",
  stdout: "pipe",
  stderr: "inherit",
})

child.stdin.write(input)
child.stdin.end()

const output = await new Response(child.stdout).text()
const exitCode = await child.exited

if (exitCode !== 0) {
  process.exit(exitCode)
}

process.stdout.write(output.trim() || JSON.stringify({ continue: true }))
process.stdout.write("\n")
