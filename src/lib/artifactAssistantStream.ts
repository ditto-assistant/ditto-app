let active = false

export const setArtifactAssistantStreamActive = (next: boolean) => {
  active = next
}

export const isArtifactAssistantStreamActive = () => active
