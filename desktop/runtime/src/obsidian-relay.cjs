const { TurnToolsRelay } = require("./turn-tools-relay.cjs")

const TOOLS = new Set([
  "vaults",
  "list_files",
  "read_note",
  "write_note",
  "edit_note",
  "manage_file",
  "daily_note",
  "search",
  "tags",
  "properties",
  "links",
  "tasks",
  "outline_wordcount",
  "templates",
  "bookmarks_and_bases",
  "history",
  "obsidian_cli",
])

class ObsidianRelay extends TurnToolsRelay {
  constructor({
    obsidian,
    getConfig = () => ({ customVaults: [], mode: "auto" }),
    ...options
  }) {
    super({ ...options, label: "Obsidian", tools: TOOLS })
    Object.assign(this, { obsidian, getConfig })
  }

  checkAvailable() {
    if (this.obsidian.listVaults(this.getConfig().customVaults).length === 0)
      throw new Error("No local Obsidian vaults are available.")
  }

  callTool(name, args) {
    return this.obsidian.callTool(name, args, this.getConfig())
  }
}

module.exports = { ObsidianRelay, OBSIDIAN_RELAY_TOOLS: TOOLS }
