const { FILE_TOOLS } = require("./local-files.cjs")
const { TurnToolsRelay } = require("./turn-tools-relay.cjs")

class LocalFilesRelay extends TurnToolsRelay {
  constructor({ files, ...options }) {
    super({ ...options, label: "file", tools: FILE_TOOLS })
    this.files = files
  }

  checkAvailable() {
    if (!this.files.listFolders().some(({ available }) => available))
      throw new Error("No granted folder is available on this computer.")
  }

  callTool(name, args) {
    return this.files.callTool(name, args)
  }
}

module.exports = { LocalFilesRelay }
