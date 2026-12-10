import {
  Archive,
  AtSign,
  BookOpen,
  Brain,
  type DittoAppIconProps,
  FilePlus,
  Network,
  PencilLine,
  Shield,
  Trash2,
  User,
} from "@/components/shell/AppIcons"
import type { Component } from "solid-js"

export {
  scopeLabel,
  scopeDescription,
  isMainScope,
} from "@/lib/appConsentScopes"

// Icon paired with a scope on the consent screen.
export function scopeIcon(scope: string): Component<DittoAppIconProps> {
  switch (scope) {
    case "memories:read:main":
      return Brain
    case "memories:create:main":
    case "memories:create:app":
      return FilePlus
    case "memories:update:main":
    case "memories:update:app":
    case "memories:write:main":
    case "memories:write:app":
      return PencilLine
    case "memories:delete:main":
    case "memories:delete:app":
      return Trash2
    case "memories:archive:main":
    case "memories:archive:app":
      return Archive
    case "memories:read:app":
      return BookOpen
    case "memories:read:subscriptions":
      return Network
    case "profile:read:name":
      return User
    case "profile:read:username":
      return AtSign
    default:
      return Shield
  }
}
