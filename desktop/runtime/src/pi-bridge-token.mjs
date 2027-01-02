import fs from "node:fs";

/** Reads a token Ditto Desktop passed through its own pipe (pi-sandbox.cjs). */
export function readBridgeToken(name) {
  const variable = `${name}_FD`;
  const fd = Number(process.env[variable]);
  delete process.env[variable];
  if (!Number.isInteger(fd) || fd < 3) return undefined;
  try {
    return fs.readFileSync(fd, "utf8") || undefined;
  } catch {
    return undefined;
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      /* Already closed. */
    }
  }
}
