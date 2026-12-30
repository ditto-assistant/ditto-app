import { createDesktopLease } from "./desktopLease"

const files = createDesktopLease("desktopFilesLease")

export const setDesktopFilesLease = files.set
export const clearDesktopFilesLease = files.clear
export const desktopFilesLease = files.get
export const withDesktopFilesMetadata = files.withMetadata
