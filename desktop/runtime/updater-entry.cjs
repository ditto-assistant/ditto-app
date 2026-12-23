// Bundled into the immutable desktop package, with Electron kept external.
module.exports = require("electron-updater")
// The standalone bundle smoke exercises the same HTTP/checksum implementation.
module.exports.ElectronHttpExecutor =
  require("electron-updater/out/electronHttpExecutor").ElectronHttpExecutor
