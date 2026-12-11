import { FLAG_DICTATION_AUDIO_UPLOAD } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { RecordingSafekeeper } from "@/lib/dictation/recordingSafekeeper"

/**
 * A factory for the safety copy of a dictation recording, bound to the
 * signed-in account. The device copy is always on; uploading to a backend
 * dictation session follows FLAG_DICTATION_AUDIO_UPLOAD, read at the moment a
 * recording starts.
 */
export function useDictationSafekeeper(): {
  createSafekeeper: () => RecordingSafekeeper | null
  ownerUid: () => string | undefined
} {
  const { user } = useAuth()
  const uploadEnabled = useFeature(FLAG_DICTATION_AUDIO_UPLOAD)
  return {
    createSafekeeper: () => {
      const uid = user()?.uid
      if (!uid) return null
      return RecordingSafekeeper.begin({ uid, upload: uploadEnabled() })
    },
    ownerUid: () => user()?.uid,
  }
}
