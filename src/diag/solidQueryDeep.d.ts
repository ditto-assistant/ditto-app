// TEMPORARY DIAGNOSTIC — never merge. Types for the filesystem-relative import
// of the real implementation. The package's `exports` map publishes no
// ./build/dev.js subpath, so neither TypeScript nor Vite can resolve it as a
// bare deep import — the shim therefore reaches it by relative path, which
// needs its own declaration.
declare module "*/node_modules/@tanstack/solid-query/build/dev.js" {
  export * from "@tanstack/solid-query"
}
