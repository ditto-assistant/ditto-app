const { createHash } = require("node:crypto")

// Every account gets its own directory, keyed by a hash of the Ditto uid so the
// folder name does not disclose the account. Shared by the capability host and
// the ditto-desktop import, which runs before any runtime is loaded.
function accountKey(uid) {
  if (typeof uid !== "string" || !uid || uid.length > 256)
    throw new Error("Sign in with Ditto first.")
  return createHash("sha256")
    .update(`ditto-desktop-account\0${uid}`)
    .digest("hex")
    .slice(0, 32)
}

module.exports = { accountKey }
