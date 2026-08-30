const SIMULATOR_PROFILE_AVATAR_PATH =
  "/assets/v2-onboarding/ditto-glyph-static.svg"
const FALLBACK_SIMULATOR_ORIGIN = "http://localhost:3000"

const simulatorOrigin = () => {
  const origin = globalThis.location?.origin
  if (typeof origin === "string" && /^https?:\/\//.test(origin)) {
    return origin
  }
  return FALLBACK_SIMULATOR_ORIGIN
}

const simulatorProfileAvatarURL = () => {
  try {
    return new URL(SIMULATOR_PROFILE_AVATAR_PATH, simulatorOrigin()).toString()
  } catch {
    return new URL(
      SIMULATOR_PROFILE_AVATAR_PATH,
      FALLBACK_SIMULATOR_ORIGIN
    ).toString()
  }
}

let profileAvatarURL: string | undefined = simulatorProfileAvatarURL()

export const getSimulatorProfileAvatarURL = () => profileAvatarURL

export const setSimulatorProfileAvatarUploaded = () => {
  profileAvatarURL = simulatorProfileAvatarURL()
  return profileAvatarURL
}

export const clearSimulatorProfileAvatar = () => {
  profileAvatarURL = undefined
}
