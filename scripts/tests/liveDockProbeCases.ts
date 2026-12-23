/** Viewport/theme cases for simulator-live-dock-layout.ts. */
export const liveDockCases = [
  { width: 375, height: 812, theme: "light", reducedMotion: false },
  { width: 375, height: 812, theme: "dark", reducedMotion: false },
  { width: 1440, height: 900, theme: "light", reducedMotion: false },
  { width: 1440, height: 900, theme: "dark", reducedMotion: false },
  { width: 375, height: 812, theme: "dark", reducedMotion: true },
] as const

export type LiveDockCase = (typeof liveDockCases)[number]

/** One id per case, used for every measurement and for a case that throws. */
export function caseIdFor(testCase: LiveDockCase): string {
  return `${testCase.width}-${testCase.theme}${
    testCase.reducedMotion ? "-reduced-motion" : ""
  }`
}
