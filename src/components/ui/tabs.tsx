import { Tabs as TabsPrimitive } from "@kobalte/core/tabs"

import { cn } from "@/lib/utils"

// Re-export Kobalte Tabs components directly - wrapping causes context issues in SolidJS
// due to eager child evaluation. Use class prop directly instead of className.
const Tabs = TabsPrimitive
const TabsList = TabsPrimitive.List
const TabsTrigger = TabsPrimitive.Trigger
const TabsContent = TabsPrimitive.Content

export { Tabs, TabsList, TabsTrigger, TabsContent, cn }
