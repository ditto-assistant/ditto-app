import { createDesktopLease } from "./desktopLease"

const obsidian = createDesktopLease("desktopObsidianLease")

export const setDesktopObsidianLease = obsidian.set
export const clearDesktopObsidianLease = obsidian.clear
export const desktopObsidianLease = obsidian.get
export const withDesktopObsidianMetadata = obsidian.withMetadata
