/**
 * Give jsdom tests Node's full WebCrypto (Ed25519, X25519, HKDF, AES-GCM).
 * Import for its side effect before code that calls `crypto.subtle`.
 */
import { webcrypto } from "node:crypto"

if (globalThis.crypto?.subtle !== webcrypto.subtle) {
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    writable: true,
    value: webcrypto,
  })
}
