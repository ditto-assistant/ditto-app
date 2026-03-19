import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import type {
  ComposerShortcutId,
  DevicePreferences,
  MessageActionId,
  UpdateDevicePreferencesRequest,
} from "@/api/devicePreferences"
import {
  DevicePreferencesSchema,
  updateDevicePreferences,
} from "@/api/devicePreferences"
import {
  ChatCustomizationOptions,
  getDefaultDevicePreferences,
  normalizeComposerShortcutIds,
  normalizeMessageActionIds,
} from "@/lib/chatCustomization"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { useAuth } from "./useAuth"

export function useDevicePreferences() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const query = useDittoQuery({
    queryKey: "devicePreferences",
    url: (userId) => `/api/v4/users/${userId}/device-preferences`,
    schema: DevicePreferencesSchema,
    staleTime: 5 * 60 * 1000,
  })

  const mutation = useMutation<
    DevicePreferences,
    Error,
    UpdateDevicePreferencesRequest
  >(() => ({
    mutationFn: updateDevicePreferences,
    onSuccess: (data, variables) => {
      queryClient.setQueryData(["devicePreferences", user()?.uid], data)
      toast.success(
        variables.apply_to_all_devices
          ? "Chat controls updated on all devices"
          : "Chat controls updated"
      )
    },
    onError: (error) => {
      toast.error(error.message || "Failed to save chat customization")
    },
  }))

  const getResolvedPreferences = (options: ChatCustomizationOptions) =>
    query.data?.has_saved_preferences
      ? query.data
      : getDefaultDevicePreferences(options)

  const getComposerShortcutIds = (options: ChatCustomizationOptions) =>
    normalizeComposerShortcutIds(
      getResolvedPreferences(options).composer_shortcuts.pinned,
      options
    )

  const getInlineMessageActionIds = (_options?: ChatCustomizationOptions) =>
    normalizeMessageActionIds(
      (query.data?.message_actions.inline ?? ["copy"]) as MessageActionId[]
    )

  const savePreferences = (input: {
    composerShortcutIds?: ComposerShortcutId[]
    inlineMessageActionIds?: MessageActionId[]
    applyToAllDevices?: boolean
  }) => {
    const request: UpdateDevicePreferencesRequest = {
      apply_to_all_devices: input.applyToAllDevices,
    }

    if (input.composerShortcutIds) {
      request.composer_shortcuts = {
        version: 1,
        pinned: input.composerShortcutIds,
      }
    }

    if (input.inlineMessageActionIds) {
      request.message_actions = {
        version: 1,
        inline: input.inlineMessageActionIds,
      }
    }

    mutation.mutate(request)
  }

  return {
    query,
    savePreferences,
    getResolvedPreferences,
    getComposerShortcutIds,
    getInlineMessageActionIds,
    get isPending() {
      return mutation.isPending
    },
  }
}
