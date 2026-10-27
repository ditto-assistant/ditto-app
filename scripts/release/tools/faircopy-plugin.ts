import { type Plugin, tool } from "@opencode-ai/plugin"
import { appendFileSync, existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { faircopyNotes } from "./faircopy-notes"

// Copied outside the agent-writable checkout before OpenCode starts. No
// caller-chosen commands, paths, configs, adapters, or environment variables.
export const FaircopyPlugin: Plugin = async ({ directory }) => ({
  tool: {
    faircopy: tool({
      description:
        "Run Faircopy CLI on all drafted release notes. Revise each error and consider warnings, then call again until clean.",
      args: {},
      async execute() {
        const planFile = process.env.PLAN_FILE
        const receiptFile = process.env.FAIRCOPY_RECEIPT
        if (!planFile || !receiptFile)
          throw new Error("PLAN_FILE and FAIRCOPY_RECEIPT must be set")
        const plan = JSON.parse(readFileSync(planFile, "utf8")) as {
          releases: { version: string }[]
        }
        const files = plan.releases
          .map(({ version }) => {
            if (!/^\d+\.\d+\.\d+$/.test(version))
              throw new Error("Invalid release version")
            return join(
              directory,
              `src/components/WhatsNew/versions/${version}.json`
            )
          })
          .filter(existsSync)
        const result = faircopyNotes(files)
        appendFileSync(
          receiptFile,
          JSON.stringify({ files, status: result.status }) + "\n"
        )
        return result.output + `\nFaircopy exit: ${result.status}`
      },
    }),
  },
})
