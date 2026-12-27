/**
 * Addresses that open the slim OnboardingApp instead of the full app. Also
 * written into index.html at build time (scripts/build/preload-full-app.ts),
 * so keep it a plain pattern without imports.
 */
export const ONBOARDING_ENTRY =
  /^\/(?:mcp|connect\/|oauth\/(?:desktop-sign-in|bittensor)$)/
