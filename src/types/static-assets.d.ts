declare module "*.jpg" {
  const src: string
  export default src
}

declare module "*.svg" {
  const src: string
  export default src
}

/** Ordered URLs of a file published in parts (scripts/build/split-large-asset.ts). */
declare module "*?parts" {
  const urls: string[]
  export default urls
}
