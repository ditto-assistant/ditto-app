import {
  type Component,
  createSignal,
  For,
  lazy,
  onCleanup,
  onSettled,
} from "solid-js"
import { Dynamic } from "@solidjs/web"
import { toast } from "@/lib/toast"
import { AppToaster } from "@/components/ui/AppToaster"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import { Plus, Search } from "lucide-solid"
import { AccountAvatar } from "@/components/AccountIdentity"
import ConnectionAccountIdentity from "@/components/apps/ConnectionAccountIdentity"
import SenderTag from "@/components/chat-message/SenderTag"
import { FusionModeControl } from "@/components/model-preferences/FusionModeControl"
import { ProviderCatalogTabs } from "@/components/model-preferences/ProviderCatalogTabs"
import {
  PROVIDER_CATALOG_ORDER,
  type ProviderCatalogID,
  providerCatalogLabel,
} from "@/lib/provider-catalogs"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import * as Card from "@/components/ui/card"
import * as Avatar from "@/components/ui/avatar"
import * as Dialog from "@/components/ui/dialog"
import * as Dropdown from "@/components/ui/dropdown-menu"
import * as Collapsible from "@/components/ui/collapsible"
import * as Popover from "@/components/ui/popover"
import * as Tooltip from "@/components/ui/tooltip"
import * as Tabs from "@/components/ui/tabs"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { ScrollArea } from "@/components/ui/scroll-area"
import { PhoneInput } from "@/components/ui/phone-input"
import { PasswordInput } from "@/components/ui/password-input"
import { ThemedSelect } from "@/components/ui/themed-select"
import { ModalButton } from "@/components/ui/buttons/ModalButton"
import { VirtualizedList } from "@/components/ui/VirtualizedList"
import ErrorState from "@/components/ui/ErrorState"
import Spinner from "@/components/ui/Spinner"
import PageLoader from "@/components/ui/loading/PageLoader"
import Layout from "@/components/ui/Layout"
import * as Brand from "@/components/brand"
import BrandWaveBanner from "@/components/brand/BrandWaveBanner"
import * as Settings from "@/components/v2/V2SettingsPrimitives"
import { V2DirectorySearch } from "@/components/v2/V2DirectorySearch"
import V2SurfaceSkeleton from "@/components/v2/V2SurfaceSkeleton"
import AppSkeleton from "@/components/skeletons/AppSkeleton"
import ChatMessageSkeleton from "@/components/skeletons/ChatMessageSkeleton"
import ConversationSkeleton from "@/components/skeletons/ConversationSkeleton"
import * as Surfaces from "@/components/skeletons/SurfaceSkeletons"
import PersonalitySkeleton from "@/components/modals/skeletons/PersonalitySkeleton"
import SettingsSkeleton from "@/components/modals/skeletons/SettingsSkeleton"
import { StatusBadge } from "@/components/agent-tasks/StatusBadge"
import {
  CollapsibleSection,
  CollapsibleText,
} from "@/components/agent-tasks/CollapsibleSection"
import type { JSX } from "@solidjs/web"

const noop = () => {}
const Row: Component<{ children: JSX.Element }> = (props) => (
  <div class="flex w-full flex-wrap items-center gap-4">{props.children}</div>
)
const Stack: Component<{ children: JSX.Element }> = (props) => (
  <div class="flex w-full min-w-0 max-w-2xl flex-col gap-5">
    {props.children}
  </div>
)

function Buttons() {
  return (
    <Stack>
      <Row>
        <Button>Continue</Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="outline">Outline</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="destructive">Delete</Button>
        <Button variant="link">Learn more</Button>
      </Row>
      <Row>
        <Button size="sm">Small</Button>
        <Button>Default</Button>
        <Button size="lg">Large</Button>
        <Button size="icon" aria-label="Add">
          <Plus />
        </Button>
        <Button disabled>Disabled</Button>
      </Row>
    </Stack>
  )
}
function Badges() {
  return (
    <Row>
      <Badge>Default</Badge>
      <Badge variant="secondary">Secondary</Badge>
      <Badge variant="outline">Outline</Badge>
      <Badge variant="destructive">Error</Badge>
    </Row>
  )
}
function Inputs() {
  return (
    <Stack>
      <Label for="catalog-name">Name</Label>
      <Input id="catalog-name" placeholder="Untitled document" />
      <Input aria-label="Filled name" value="Research notes" />
      <Input
        aria-label="Invalid name"
        aria-invalid="true"
        value=""
        placeholder="Name required"
      />
      <Input aria-label="Disabled name" disabled value="Unavailable" />
    </Stack>
  )
}
function Textareas() {
  return (
    <Stack>
      <Label for="catalog-notes">Notes</Label>
      <Textarea id="catalog-notes" placeholder="Add a note" />
      <Textarea
        aria-label="Filled notes"
        value="Project notes and next steps."
      />
      <Textarea
        disabled
        aria-label="Disabled notes"
        placeholder="Unavailable"
      />
    </Stack>
  )
}
function Passwords() {
  const [value, setValue] = createSignal("catalog-example")
  const [visible, setVisible] = createSignal(false)
  return (
    <Stack>
      <PasswordInput
        id="catalog-password"
        label="Password"
        value={value()}
        onInput={(e) => setValue(e.currentTarget.value)}
        placeholder="Password"
        showPassword={visible()}
        togglePasswordVisibility={() => setVisible(!visible())}
      />
    </Stack>
  )
}
function Phones() {
  return (
    <Stack>
      <Label>Phone number</Label>
      <PhoneInput onChange={noop} />
      <PhoneInput onChange={noop} disabled />
    </Stack>
  )
}
function Switches() {
  const [checked, setChecked] = createSignal(true)
  return (
    <Row>
      <Switch aria-label="Enabled" checked={checked()} onChange={setChecked} />
      <Switch aria-label="Off" checked={false} />
      <Switch aria-label="Disabled" disabled checked />
      <Switch aria-label="Disabled off" disabled checked={false} />
    </Row>
  )
}
function Selects() {
  const [value, setValue] = createSignal("system")
  const options = [
    { value: "system", label: "System" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
  ]
  return (
    <Stack>
      <ThemedSelect
        aria-label="Appearance"
        value={value()}
        onChange={setValue}
        options={options}
      />
      <ThemedSelect
        aria-label="Disabled appearance"
        disabled
        value="system"
        onChange={noop}
        options={options}
      />
    </Stack>
  )
}
function Cards() {
  return (
    <Card.Card class="w-full max-w-md">
      <Card.CardHeader>
        <Card.CardTitle>Research notes</Card.CardTitle>
        <Card.CardDescription>Updated today</Card.CardDescription>
        <Card.CardAction>
          <Button variant="ghost" size="icon" aria-label="Add">
            <Plus />
          </Button>
        </Card.CardAction>
      </Card.CardHeader>
      <Card.CardContent>
        <p>Project outline</p>
      </Card.CardContent>
      <Card.CardFooter>
        <Button variant="outline">Open document</Button>
      </Card.CardFooter>
    </Card.Card>
  )
}
function Avatars() {
  return (
    <Row>
      <Avatar.Avatar>
        <Avatar.AvatarFallback>JD</Avatar.AvatarFallback>
      </Avatar.Avatar>
      <Avatar.Avatar class="size-12">
        <Avatar.AvatarFallback>DT</Avatar.AvatarFallback>
      </Avatar.Avatar>
      <Avatar.Avatar>
        <Avatar.AvatarImage
          src="/icons/square/apple-touch-icon.png"
          alt="Ditto"
        />
        <Avatar.AvatarFallback>D</Avatar.AvatarFallback>
      </Avatar.Avatar>
    </Row>
  )
}
function Tabset() {
  return (
    <Tabs.Tabs defaultValue="all" class="w-full max-w-lg">
      <Tabs.TabsList class="flex gap-2 border-b border-border">
        <Tabs.TabsTrigger
          class="min-h-11 px-4 data-[selected]:border-b-2 data-[selected]:border-foreground"
          value="all"
        >
          All files
        </Tabs.TabsTrigger>
        <Tabs.TabsTrigger
          class="min-h-11 px-4 data-[selected]:border-b-2 data-[selected]:border-foreground"
          value="starred"
        >
          Starred
        </Tabs.TabsTrigger>
        <Tabs.TabsTrigger class="min-h-11 px-4" value="disabled" disabled>
          Disabled
        </Tabs.TabsTrigger>
      </Tabs.TabsList>
      <Tabs.TabsContent value="all" class="py-4">
        Research notes
      </Tabs.TabsContent>
      <Tabs.TabsContent value="starred" class="py-4">
        Project brief
      </Tabs.TabsContent>
    </Tabs.Tabs>
  )
}
function Collapsibles() {
  return (
    <Collapsible.Collapsible defaultOpen class="w-full max-w-lg">
      <Collapsible.CollapsibleTrigger as={Button} variant="outline">
        Documents
      </Collapsible.CollapsibleTrigger>
      <Collapsible.CollapsibleContent class="py-4">
        Research notes
      </Collapsible.CollapsibleContent>
    </Collapsible.Collapsible>
  )
}
function Dialogs() {
  return (
    <Dialog.Dialog defaultOpen>
      <Dialog.DialogTrigger as={Button} variant="outline">
        Open dialog
      </Dialog.DialogTrigger>
      <Dialog.DialogContent>
        <Dialog.DialogHeader>
          <Dialog.DialogTitle>Rename document</Dialog.DialogTitle>
          <Dialog.DialogDescription>Document name</Dialog.DialogDescription>
        </Dialog.DialogHeader>
        <Input aria-label="Document name" value="Research notes" />
        <Dialog.DialogFooter>
          <Dialog.DialogClose as={Button} variant="outline">
            Cancel
          </Dialog.DialogClose>
          <Dialog.DialogClose as={Button}>Save</Dialog.DialogClose>
        </Dialog.DialogFooter>
      </Dialog.DialogContent>
    </Dialog.Dialog>
  )
}
function Dropdowns() {
  const [checked, setChecked] = createSignal(true)
  const [sort, setSort] = createSignal("updated")
  return (
    <Dropdown.DropdownMenu defaultOpen placement="bottom-start">
      <Dropdown.DropdownMenuTrigger as={Button} variant="outline">
        File options
      </Dropdown.DropdownMenuTrigger>
      <Dropdown.DropdownMenuContent>
        <Dropdown.DropdownMenuGroup>
          <Dropdown.DropdownMenuLabel>
            Research notes
          </Dropdown.DropdownMenuLabel>
          <Dropdown.DropdownMenuItem>
            Open<Dropdown.DropdownMenuShortcut>↵</Dropdown.DropdownMenuShortcut>
          </Dropdown.DropdownMenuItem>
          <Dropdown.DropdownMenuItem>Rename</Dropdown.DropdownMenuItem>
          <Dropdown.DropdownMenuCheckboxItem
            checked={checked()}
            onChange={setChecked}
          >
            Starred
          </Dropdown.DropdownMenuCheckboxItem>
          <Dropdown.DropdownMenuSeparator />
          <Dropdown.DropdownMenuSub>
            <Dropdown.DropdownMenuSubTrigger>
              Move to
            </Dropdown.DropdownMenuSubTrigger>
            <Dropdown.DropdownMenuSubContent>
              <Dropdown.DropdownMenuItem>Documents</Dropdown.DropdownMenuItem>
              <Dropdown.DropdownMenuItem>Projects</Dropdown.DropdownMenuItem>
            </Dropdown.DropdownMenuSubContent>
          </Dropdown.DropdownMenuSub>
          <Dropdown.DropdownMenuSeparator />
          <Dropdown.DropdownMenuRadioGroup value={sort()} onChange={setSort}>
            <Dropdown.DropdownMenuRadioItem value="updated">
              Last updated
            </Dropdown.DropdownMenuRadioItem>
            <Dropdown.DropdownMenuRadioItem value="name">
              Name
            </Dropdown.DropdownMenuRadioItem>
          </Dropdown.DropdownMenuRadioGroup>
          <Dropdown.DropdownMenuSeparator />
          <Dropdown.DropdownMenuItem disabled>
            Download unavailable
          </Dropdown.DropdownMenuItem>
          <Dropdown.DropdownMenuItem variant="destructive">
            Delete
          </Dropdown.DropdownMenuItem>
        </Dropdown.DropdownMenuGroup>
      </Dropdown.DropdownMenuContent>
    </Dropdown.DropdownMenu>
  )
}
function Popovers() {
  return (
    <Popover.Popover defaultOpen placement="bottom-start">
      <Popover.PopoverTrigger as={Button} variant="outline">
        Edit link
      </Popover.PopoverTrigger>
      <Popover.PopoverContent class="w-72">
        <Stack>
          <Label for="catalog-url">Link</Label>
          <Input id="catalog-url" value="https://example.com" />
          <Button>Apply</Button>
        </Stack>
      </Popover.PopoverContent>
    </Popover.Popover>
  )
}
function Tooltips() {
  return (
    <Tooltip.Tooltip defaultOpen>
      <Tooltip.TooltipTrigger
        as={Button}
        variant="outline"
        size="icon"
        aria-label="Search"
      >
        <Search />
      </Tooltip.TooltipTrigger>
      <Tooltip.TooltipContent>Search</Tooltip.TooltipContent>
    </Tooltip.Tooltip>
  )
}
function ScrollAreas() {
  return (
    <ScrollArea class="h-64 w-full max-w-md rounded-lg border border-border">
      <For each={Array.from({ length: 20 }, (_, i) => `Document ${i + 1}`)}>
        {(name) => <div class="border-b border-border px-4 py-3">{name}</div>}
      </For>
    </ScrollArea>
  )
}
function Virtualized() {
  return (
    <VirtualizedList
      items={Array.from({ length: 50 }, (_, i) => `Document ${i + 1}`)}
      itemHeight={48}
      class="h-72 w-full max-w-md"
      renderItem={(name) => (
        <div class="flex h-12 items-center border-b border-border px-4">
          {name}
        </div>
      )}
    />
  )
}
function Separators() {
  return (
    <Stack>
      <div>Documents</div>
      <Separator />
      <Row>
        <span>Files</span>
        <Separator orientation="vertical" class="h-6" />
        <span>Starred</span>
      </Row>
    </Stack>
  )
}
function Skeletons() {
  return (
    <Stack>
      <Row>
        <Skeleton class="size-10 rounded-full" />
        <Skeleton class="h-4 w-40" />
      </Row>
      <Skeleton class="h-4 w-full" />
      <Skeleton class="h-4 w-2/3" />
      <Skeleton class="h-40 w-full rounded-xl" />
    </Stack>
  )
}
function Spinners() {
  return (
    <Row>
      <For each={["xs", "sm", "md", "lg", "xl"] as const}>
        {(size) => <Spinner size={size} />}
      </For>
    </Row>
  )
}
function ModalButtons() {
  return (
    <Row>
      <ModalButton icon={<Plus />}>Add file</ModalButton>
      <ModalButton isLoading>Saving</ModalButton>
      <ModalButton disabled>Disabled</ModalButton>
    </Row>
  )
}
function BrandSwitches() {
  const [checked, setChecked] = createSignal(true)
  return (
    <Row>
      <Brand.DittoSwitch
        label="Notifications"
        checked={checked()}
        onChange={setChecked}
      />
      <Brand.DittoSwitch
        label="Disabled"
        checked={false}
        onChange={noop}
        disabled
      />
    </Row>
  )
}
function WorkspacePills() {
  const [value, setValue] = createSignal("personal")
  return (
    <Brand.DittoWorkspacePill
      value={value()}
      onChange={setValue}
      options={[
        { value: "personal", label: "Personal" },
        { value: "team", label: "Team" },
      ]}
    />
  )
}
function SettingsRows() {
  const [checked, setChecked] = createSignal(true)
  const [open, setOpen] = createSignal(true)
  return (
    <Settings.V2SettingsPage>
      <Settings.V2SettingsIntro title="Preferences" />
      <Settings.V2SettingsGroup title="Appearance">
        <Settings.V2SettingsRow
          title="Dark mode"
          action={
            <Switch
              aria-label="Dark mode"
              checked={checked()}
              onChange={setChecked}
            />
          }
        />
        <Settings.V2SettingsActionRow
          title="Language"
          description="English"
          ariaLabel="Language"
          onActivate={noop}
        />
        <Settings.V2SettingsDisclosure
          label="Advanced appearance"
          title="Advanced"
          open={open()}
          onOpenChange={setOpen}
        >
          <Settings.V2SettingsRow
            title="Reduce motion"
            action={<Switch aria-label="Reduce motion" />}
          />
        </Settings.V2SettingsDisclosure>
      </Settings.V2SettingsGroup>
      <Settings.V2SettingsGroup title="Connections">
        <Settings.V2SettingsEmpty
          title="No connections"
          action={<Button variant="outline">Add connection</Button>}
        />
      </Settings.V2SettingsGroup>
    </Settings.V2SettingsPage>
  )
}
function DirectorySearch() {
  const [value, setValue] = createSignal("")
  return (
    <V2DirectorySearch
      value={value()}
      onInput={setValue}
      placeholder="Search files"
    />
  )
}
function StatusBadges() {
  return (
    <Row>
      <For
        each={
          [
            "awaiting_approval",
            "pending",
            "running",
            "completed",
            "failed",
            "cancelled",
          ] as const
        }
      >
        {(status) => <StatusBadge status={status} />}
      </For>
    </Row>
  )
}
function CollapsibleSections() {
  return (
    <Stack>
      <CollapsibleSection title="Details">
        <p>Research notes</p>
      </CollapsibleSection>
      <CollapsibleText
        threshold={60}
        text="Research notes include the project overview, source material, decisions, and next steps."
      />
    </Stack>
  )
}
function Toasts() {
  let toastId: string | number | undefined
  onSettled(() => {
    toastId = toast.success("Document saved", { duration: Infinity })
  })
  onCleanup(() => {
    if (toastId !== undefined) toast.dismiss(toastId)
  })
  return (
    <>
      <AppToaster />
      <Row>
        <Button
          variant="outline"
          onClick={() => toast.success("Document saved")}
        >
          Success
        </Button>
        <Button
          variant="outline"
          onClick={() => toast.error("Could not save document")}
        >
          Error
        </Button>
      </Row>
    </>
  )
}
function ListSentinels() {
  return (
    <Stack>
      <InfiniteListSentinel
        label="files"
        hasMore={() => true}
        isFetching={() => false}
        fetchNext={noop}
      />
      <InfiniteListSentinel
        label="files"
        hasMore={() => true}
        isFetching={() => true}
        fetchNext={noop}
      />
      <InfiniteListSentinel
        label="files"
        hasMore={() => true}
        isFetching={() => false}
        isError={() => true}
        fetchNext={noop}
      />
    </Stack>
  )
}
function ProviderTabs() {
  const [value, setValue] = createSignal<ProviderCatalogID>("openrouter")
  return (
    <ProviderCatalogTabs
      mobileScrollable
      options={PROVIDER_CATALOG_ORDER.map((id) => ({
        id,
        label: providerCatalogLabel(id),
      }))}
      activeCatalog={value()}
      onSelect={setValue}
    />
  )
}
function FusionModes() {
  const [enabled, setEnabled] = createSignal(true)
  return (
    <Stack>
      <FusionModeControl
        count={3}
        enabled={enabled()}
        onToggle={() => setEnabled(!enabled())}
      />
      <FusionModeControl
        count={3}
        enabled={enabled()}
        compact
        onToggle={() => setEnabled(!enabled())}
      />
    </Stack>
  )
}
function AccountAvatars() {
  return (
    <Row>
      <AccountAvatar
        account={{
          uid: "catalog-jordan",
          email: "jordan@example.com",
          displayName: "Jordan Davis",
          photoURL: null,
        }}
      />
      <AccountAvatar
        account={{
          uid: "catalog-alex",
          email: "alex@example.com",
          displayName: "Alex Lee",
          photoURL: null,
        }}
      />
    </Row>
  )
}
function ConnectionIdentities() {
  return (
    <Stack>
      <For each={["ACTIVE", "EXPIRED", "REVOKED"] as const}>
        {(status) => (
          <ConnectionAccountIdentity
            connection={{
              id: `catalog-${status}`,
              status,
              alias: "Personal",
              identity: { name: "Jordan Davis", email: "jordan@example.com" },
            }}
            fallbackLabel="Google"
          />
        )}
      </For>
    </Stack>
  )
}
const familyComponents: Record<string, Component> = {
  AccountIdentity: AccountAvatars,
  "apps/ConnectionAccountIdentity": ConnectionIdentities,
  "chat-message/SenderTag": () => (
    <Row>
      <SenderTag
        identity={{ uid: "catalog-jordan", label: "Jordan", resolved: true }}
      />
      <SenderTag
        identity={{ uid: "catalog-alex", label: "Alex", resolved: true }}
      />
    </Row>
  ),
  "model-preferences/FusionModeControl": FusionModes,
  "model-preferences/ProviderCatalogTabs": ProviderTabs,
  "ui/AppToaster": Toasts,
  "ui/InfiniteListSentinel": ListSentinels,
  "ui/button": Buttons,
  "ui/badge": Badges,
  "ui/input": Inputs,
  "ui/label": Inputs,
  "ui/textarea": Textareas,
  "ui/password-input": Passwords,
  "ui/phone-input": Phones,
  "ui/switch": Switches,
  "ui/themed-select": Selects,
  "ui/card": Cards,
  "ui/avatar": Avatars,
  "ui/tabs": Tabset,
  "ui/collapsible": Collapsibles,
  "ui/dialog": Dialogs,
  "ui/dropdown-menu": Dropdowns,
  "ui/popover": Popovers,
  "ui/tooltip": Tooltips,
  "ui/scroll-area": ScrollAreas,
  "ui/separator": Separators,
  "ui/skeleton": Skeletons,
  "ui/Spinner": Spinners,
  "ui/VirtualizedList": Virtualized,
  "ui/ErrorState": () => (
    <ErrorState
      title="Could not load files"
      message="Check your connection and try again."
      onRetry={noop}
    />
  ),
  "ui/loading/PageLoader": () => <PageLoader />,
  "ui/buttons/ModalButton": ModalButtons,
  "ui/Layout": () => (
    <Layout class="w-full">
      <Cards />
    </Layout>
  ),
  "brand/DittoAvatar": () => (
    <Row>
      <Brand.DittoAvatar name="Jordan Davis" />
      <Brand.DittoAvatar name="Alex Lee" size={56} />
    </Row>
  ),
  "brand/DittoGlyph": () => <Brand.DittoGlyph size={64} />,
  "brand/DittoLogo": () => <Brand.DittoLogo size="lg" />,
  "brand/DittoLoader": () => (
    <Row>
      <Brand.DittoLoader size={48} />
      <Brand.DittoLoader size={48} done />
    </Row>
  ),
  "brand/DittoSweepGlyph": () => (
    <Row>
      <Brand.DittoSweepGlyph size={48} />
      <Brand.DittoSweepGlyph size={48} done />
    </Row>
  ),
  "brand/DittoStepDots": () => <Brand.DittoStepDots count={5} active={2} />,
  "brand/DittoThinking": () => <Brand.DittoThinking />,
  "brand/DittoGestureCoach": () => <Brand.DittoGestureCoach />,
  "brand/DittoSwitch": BrandSwitches,
  "brand/DittoWorkspacePill": WorkspacePills,
  "brand/DittoSwipeStamp": () => (
    <Row>
      <Brand.DittoSwipeStamp side="left" label="Later" coach />
      <Brand.DittoSwipeStamp side="right" label="Review" coach />
    </Row>
  ),
  "brand/BrandWaveBanner": () => <BrandWaveBanner />,
  "brand/LiveFaceWordmarkMorph": () => <Brand.LiveFaceWordmarkMorph />,
  "brand/DittoWaveMark": () => (
    <Row>
      <Brand.DittoWaveGlyph size={48} />
      <Brand.DittoWaveWordmark />
    </Row>
  ),
  "v2/V2SettingsPrimitives": SettingsRows,
  "v2/V2DirectorySearch": DirectorySearch,
  "v2/V2SurfaceSkeleton": () => <V2SurfaceSkeleton />,
  "skeletons/AppSkeleton": () => <AppSkeleton />,
  "skeletons/ChatMessageSkeleton": () => (
    <Stack>
      <ChatMessageSkeleton isUser />
      <ChatMessageSkeleton isUser={false} />
    </Stack>
  ),
  "skeletons/ConversationSkeleton": () => <ConversationSkeleton />,
  "modals/skeletons/PersonalitySkeleton": () => <PersonalitySkeleton />,
  "modals/skeletons/SettingsSkeleton": () => <SettingsSkeleton />,
  "agent-tasks/StatusBadge": StatusBadges,
  "agent-tasks/CollapsibleSection": CollapsibleSections,
}

const surfaceComponents: Record<string, Component> = {
  BrowserSkeleton: Surfaces.BrowserSkeleton,
  FilesSkeleton: Surfaces.FilesSkeleton,
  AgentTasksSkeleton: Surfaces.AgentTasksSkeleton,
  MemoriesSkeleton: Surfaces.MemoriesSkeleton,
}
const releaseModules = import.meta.glob<{ default: Component }>(
  "../components/WhatsNew/versions/V0_*.tsx"
)
const releaseComponents: Record<string, Component> = {}
for (const [path, load] of Object.entries(releaseModules)) {
  releaseComponents[path.replace("../components/", "").replace(/\.tsx$/, "")] =
    lazy(load)
}

// Each primitive subpart is shown inside its real owning component context.
const fixtureFamilies: Record<string, string> = {
  "element-account-identity-account-avatar": "AccountIdentity",
  "element-apps-connection-account-identity-connection-account-identity":
    "apps/ConnectionAccountIdentity",
  "element-chat-message-sender-tag-sender-tag": "chat-message/SenderTag",
  "element-model-preferences-fusion-mode-control-fusion-mode-control":
    "model-preferences/FusionModeControl",
  "element-model-preferences-provider-catalog-tabs-provider-catalog-tabs":
    "model-preferences/ProviderCatalogTabs",

  "element-ui-app-toaster-app-toaster": "ui/AppToaster",
  "element-ui-infinite-list-sentinel-infinite-list-sentinel":
    "ui/InfiniteListSentinel",

  "element-agent-tasks-collapsible-section-collapsible-section":
    "agent-tasks/CollapsibleSection",
  "element-agent-tasks-collapsible-section-collapsible-text":
    "agent-tasks/CollapsibleSection",
  "element-agent-tasks-status-badge-status-badge": "agent-tasks/StatusBadge",
  "element-brand-brand-wave-banner-brand-wave-banner": "brand/BrandWaveBanner",
  "element-brand-ditto-avatar-ditto-avatar": "brand/DittoAvatar",
  "element-brand-ditto-gesture-coach-ditto-gesture-coach":
    "brand/DittoGestureCoach",
  "element-brand-ditto-glyph-ditto-glyph": "brand/DittoGlyph",
  "element-brand-ditto-loader-ditto-loader": "brand/DittoLoader",
  "element-brand-ditto-logo-ditto-logo": "brand/DittoLogo",
  "element-brand-ditto-step-dots-ditto-step-dots": "brand/DittoStepDots",
  "element-brand-ditto-sweep-glyph-ditto-sweep-glyph": "brand/DittoSweepGlyph",
  "element-brand-ditto-swipe-stamp-ditto-swipe-stamp": "brand/DittoSwipeStamp",
  "element-brand-ditto-switch-ditto-switch": "brand/DittoSwitch",
  "element-brand-ditto-thinking-ditto-thinking": "brand/DittoThinking",
  "element-brand-ditto-wave-mark-ditto-wave-glyph": "brand/DittoWaveMark",
  "element-brand-ditto-wave-mark-ditto-wave-wordmark": "brand/DittoWaveMark",
  "element-brand-ditto-workspace-pill-ditto-workspace-pill":
    "brand/DittoWorkspacePill",
  "element-brand-live-face-wordmark-morph-live-mode-face-geometry":
    "brand/LiveFaceWordmarkMorph",
  "element-brand-live-face-wordmark-morph-live-mode-face-mark":
    "brand/LiveFaceWordmarkMorph",
  "element-brand-live-face-wordmark-morph-live-face-wordmark-morph":
    "brand/LiveFaceWordmarkMorph",
  "element-modals-skeletons-personality-skeleton-personality-skeleton":
    "modals/skeletons/PersonalitySkeleton",
  "element-modals-skeletons-settings-skeleton-settings-skeleton":
    "modals/skeletons/SettingsSkeleton",
  "element-skeletons-app-skeleton-app-skeleton": "skeletons/AppSkeleton",
  "element-skeletons-app-skeleton-mobile-skeleton": "skeletons/AppSkeleton",
  "element-skeletons-app-skeleton-widescreen-skeleton": "skeletons/AppSkeleton",
  "element-skeletons-app-skeleton-top-bar-skeleton": "skeletons/AppSkeleton",
  "element-skeletons-app-skeleton-chat-feed-skeleton": "skeletons/AppSkeleton",
  "element-skeletons-app-skeleton-send-message-skeleton":
    "skeletons/AppSkeleton",
  "element-skeletons-chat-message-skeleton-chat-message-skeleton":
    "skeletons/ChatMessageSkeleton",
  "element-skeletons-conversation-skeleton-conversation-skeleton":
    "skeletons/ConversationSkeleton",
  "element-skeletons-surface-skeletons-block": "surface/FilesSkeleton",
  "element-skeletons-surface-skeletons-list-row-skeleton":
    "surface/FilesSkeleton",
  "element-skeletons-surface-skeletons-browser-skeleton":
    "surface/BrowserSkeleton",
  "element-skeletons-surface-skeletons-files-skeleton": "surface/FilesSkeleton",
  "element-skeletons-surface-skeletons-agent-tasks-skeleton":
    "surface/AgentTasksSkeleton",
  "element-skeletons-surface-skeletons-memories-skeleton":
    "surface/MemoriesSkeleton",
  "element-ui-error-state-error-state": "ui/ErrorState",
  "element-ui-layout-layout": "ui/Layout",
  "element-ui-spinner-spinner": "ui/Spinner",
  "element-ui-virtualized-list-virtualized-list": "ui/VirtualizedList",
  "element-ui-avatar-avatar": "ui/avatar",
  "element-ui-avatar-avatar-image": "ui/avatar",
  "element-ui-avatar-avatar-fallback": "ui/avatar",
  "element-ui-badge-badge": "ui/badge",
  "element-ui-button-button": "ui/button",
  "element-ui-buttons-modal-button-modal-button": "ui/buttons/ModalButton",
  "element-ui-card-card": "ui/card",
  "element-ui-card-card-header": "ui/card",
  "element-ui-card-card-title": "ui/card",
  "element-ui-card-card-description": "ui/card",
  "element-ui-card-card-action": "ui/card",
  "element-ui-card-card-content": "ui/card",
  "element-ui-card-card-footer": "ui/card",
  "element-ui-collapsible-collapsible": "ui/collapsible",
  "element-ui-collapsible-collapsible-trigger": "ui/collapsible",
  "element-ui-collapsible-collapsible-content": "ui/collapsible",
  "element-ui-dialog-dialog": "ui/dialog",
  "element-ui-dialog-dialog-trigger": "ui/dialog",
  "element-ui-dialog-dialog-portal": "ui/dialog",
  "element-ui-dialog-dialog-close": "ui/dialog",
  "element-ui-dialog-dialog-overlay": "ui/dialog",
  "element-ui-dialog-dialog-content": "ui/dialog",
  "element-ui-dialog-dialog-header": "ui/dialog",
  "element-ui-dialog-dialog-footer": "ui/dialog",
  "element-ui-dialog-dialog-title": "ui/dialog",
  "element-ui-dialog-dialog-description": "ui/dialog",
  "element-ui-dropdown-menu-dropdown-menu": "ui/dropdown-menu",
  "element-ui-dropdown-menu-dropdown-menu-portal": "ui/dropdown-menu",
  "element-ui-dropdown-menu-dropdown-menu-trigger": "ui/dropdown-menu",
  "element-ui-dropdown-menu-dropdown-menu-content": "ui/dropdown-menu",
  "element-ui-dropdown-menu-dropdown-menu-group": "ui/dropdown-menu",
  "element-ui-dropdown-menu-dropdown-menu-item": "ui/dropdown-menu",
  "element-ui-dropdown-menu-dropdown-menu-checkbox-item": "ui/dropdown-menu",
  "element-ui-dropdown-menu-dropdown-menu-radio-group": "ui/dropdown-menu",
  "element-ui-dropdown-menu-dropdown-menu-radio-item": "ui/dropdown-menu",
  "element-ui-dropdown-menu-dropdown-menu-label": "ui/dropdown-menu",
  "element-ui-dropdown-menu-dropdown-menu-separator": "ui/dropdown-menu",
  "element-ui-dropdown-menu-dropdown-menu-shortcut": "ui/dropdown-menu",
  "element-ui-dropdown-menu-dropdown-menu-sub": "ui/dropdown-menu",
  "element-ui-dropdown-menu-dropdown-menu-sub-trigger": "ui/dropdown-menu",
  "element-ui-dropdown-menu-dropdown-menu-sub-content": "ui/dropdown-menu",
  "element-ui-input-input": "ui/input",
  "element-ui-label-label": "ui/label",
  "element-ui-loading-page-loader-page-loader": "ui/loading/PageLoader",
  "element-ui-password-input-password-input": "ui/password-input",
  "element-ui-phone-input-phone-input": "ui/phone-input",
  "element-ui-popover-popover": "ui/popover",
  "element-ui-popover-popover-trigger": "ui/popover",
  "element-ui-popover-popover-portal": "ui/popover",
  "element-ui-popover-popover-content": "ui/popover",
  "element-ui-popover-popover-anchor": "ui/popover",
  "element-ui-scroll-area-scroll-area": "ui/scroll-area",
  "element-ui-separator-separator": "ui/separator",
  "element-ui-skeleton-skeleton": "ui/skeleton",
  "element-ui-switch-switch": "ui/switch",
  "element-ui-tabs-tabs-list": "ui/tabs",
  "element-ui-tabs-tabs-trigger": "ui/tabs",
  "element-ui-tabs-tabs-content": "ui/tabs",
  "element-ui-textarea-textarea": "ui/textarea",
  "element-ui-themed-select-themed-select": "ui/themed-select",
  "element-ui-tooltip-tooltip-provider": "ui/tooltip",
  "element-ui-tooltip-tooltip": "ui/tooltip",
  "element-ui-tooltip-tooltip-trigger": "ui/tooltip",
  "element-ui-tooltip-tooltip-content": "ui/tooltip",
  "element-v2-v2-directory-search-v2-directory-search": "v2/V2DirectorySearch",
  "element-v2-v2-settings-primitives-v2-settings-page":
    "v2/V2SettingsPrimitives",
  "element-v2-v2-settings-primitives-v2-settings-intro":
    "v2/V2SettingsPrimitives",
  "element-v2-v2-settings-primitives-v2-settings-group":
    "v2/V2SettingsPrimitives",
  "element-v2-v2-settings-primitives-v2-settings-row-content":
    "v2/V2SettingsPrimitives",
  "element-v2-v2-settings-primitives-v2-settings-row":
    "v2/V2SettingsPrimitives",
  "element-v2-v2-settings-primitives-v2-settings-action-row":
    "v2/V2SettingsPrimitives",
  "element-v2-v2-settings-primitives-v2-settings-disclosure":
    "v2/V2SettingsPrimitives",
  "element-v2-v2-settings-primitives-v2-settings-empty":
    "v2/V2SettingsPrimitives",
  "element-v2-v2-surface-skeleton-v2-surface-skeleton": "v2/V2SurfaceSkeleton",
  "element-whatsnew-versions-v0-11-54": "WhatsNew/versions/V0_11_54",
  "element-whatsnew-versions-v0-11-55": "WhatsNew/versions/V0_11_55",
  "element-whatsnew-versions-v0-11-56": "WhatsNew/versions/V0_11_56",
  "element-whatsnew-versions-v0-11-57": "WhatsNew/versions/V0_11_57",
  "element-whatsnew-versions-v0-11-58": "WhatsNew/versions/V0_11_58",
  "element-whatsnew-versions-v0-11-60": "WhatsNew/versions/V0_11_60",
  "element-whatsnew-versions-v0-11-61": "WhatsNew/versions/V0_11_61",
  "element-whatsnew-versions-v0-11-62": "WhatsNew/versions/V0_11_62",
  "element-whatsnew-versions-v0-11-63": "WhatsNew/versions/V0_11_63",
  "element-whatsnew-versions-v0-11-64": "WhatsNew/versions/V0_11_64",
  "element-whatsnew-versions-v0-11-65": "WhatsNew/versions/V0_11_65",
  "element-whatsnew-versions-v0-11-66": "WhatsNew/versions/V0_11_66",
  "element-whatsnew-versions-v0-12-0": "WhatsNew/versions/V0_12_0",
  "element-whatsnew-versions-v0-12-1": "WhatsNew/versions/V0_12_1",
  "element-whatsnew-versions-v0-13-0": "WhatsNew/versions/V0_13_0",
  "element-whatsnew-versions-v0-13-1": "WhatsNew/versions/V0_13_1",
  "element-whatsnew-versions-v0-14-0": "WhatsNew/versions/V0_14_0",
  "element-whatsnew-versions-v0-14-1": "WhatsNew/versions/V0_14_1",
  "element-whatsnew-versions-v0-14-2": "WhatsNew/versions/V0_14_2",
  "element-whatsnew-versions-v0-14-3": "WhatsNew/versions/V0_14_3",
  "element-whatsnew-versions-v0-14-4": "WhatsNew/versions/V0_14_4",
  "element-whatsnew-versions-v0-14-5": "WhatsNew/versions/V0_14_5",
  "element-whatsnew-versions-v0-14-6": "WhatsNew/versions/V0_14_6",
  "element-whatsnew-versions-v0-15-0": "WhatsNew/versions/V0_15_0",
  "element-whatsnew-versions-v0-15-1": "WhatsNew/versions/V0_15_1",
  "element-whatsnew-versions-v0-15-2": "WhatsNew/versions/V0_15_2",
  "element-whatsnew-versions-v0-15-3": "WhatsNew/versions/V0_15_3",
  "element-whatsnew-versions-v0-15-4": "WhatsNew/versions/V0_15_4",
  "element-whatsnew-versions-v0-15-5": "WhatsNew/versions/V0_15_5",
  "element-whatsnew-versions-v0-15-6": "WhatsNew/versions/V0_15_6",
  "element-whatsnew-versions-v0-15-7": "WhatsNew/versions/V0_15_7",
  "element-whatsnew-versions-v0-16-0": "WhatsNew/versions/V0_16_0",
  "element-whatsnew-versions-v0-16-1": "WhatsNew/versions/V0_16_1",
  "element-whatsnew-versions-v0-16-2": "WhatsNew/versions/V0_16_2",
  "element-whatsnew-versions-v0-16-3": "WhatsNew/versions/V0_16_3",
  "element-whatsnew-versions-v0-17-0": "WhatsNew/versions/V0_17_0",
  "element-whatsnew-versions-v0-17-1": "WhatsNew/versions/V0_17_1",
  "element-whatsnew-versions-v0-17-2": "WhatsNew/versions/V0_17_2",
  "element-whatsnew-versions-v0-17-3": "WhatsNew/versions/V0_17_3",
  "element-whatsnew-versions-v0-17-4": "WhatsNew/versions/V0_17_4",
  "element-whatsnew-versions-v0-18-0": "WhatsNew/versions/V0_18_0",
  "element-whatsnew-versions-v0-19-0": "WhatsNew/versions/V0_19_0",
  "element-whatsnew-versions-v0-19-1": "WhatsNew/versions/V0_19_1",
  "element-whatsnew-versions-v0-20-0": "WhatsNew/versions/V0_20_0",
  "element-whatsnew-versions-v0-20-1": "WhatsNew/versions/V0_20_1",
  "element-whatsnew-versions-v0-20-2": "WhatsNew/versions/V0_20_2",
  "element-whatsnew-versions-v0-21-0": "WhatsNew/versions/V0_21_0",
  "element-whatsnew-versions-v0-21-1": "WhatsNew/versions/V0_21_1",
  "element-whatsnew-versions-v0-21-2": "WhatsNew/versions/V0_21_2",
  "element-whatsnew-versions-v0-21-3": "WhatsNew/versions/V0_21_3",
  "element-whatsnew-versions-v0-22-0": "WhatsNew/versions/V0_22_0",
  "element-whatsnew-versions-v0-23-0": "WhatsNew/versions/V0_23_0",
  "element-whatsnew-versions-v0-24-0": "WhatsNew/versions/V0_24_0",
  "element-whatsnew-versions-v0-25-0": "WhatsNew/versions/V0_25_0",
  "element-whatsnew-versions-v0-26-0": "WhatsNew/versions/V0_26_0",
  "element-whatsnew-versions-v0-27-0": "WhatsNew/versions/V0_27_0",
  "element-whatsnew-versions-v0-28-0": "WhatsNew/versions/V0_28_0",
  "element-whatsnew-versions-v0-29-0": "WhatsNew/versions/V0_29_0",
  "element-whatsnew-versions-v0-30-0": "WhatsNew/versions/V0_30_0",
  "element-whatsnew-versions-v0-30-1": "WhatsNew/versions/V0_30_1",
  "element-whatsnew-versions-v0-30-2": "WhatsNew/versions/V0_30_2",
  "element-whatsnew-versions-v0-31-0": "WhatsNew/versions/V0_31_0",
  "element-whatsnew-versions-v0-31-1": "WhatsNew/versions/V0_31_1",
  "element-whatsnew-versions-v0-31-2": "WhatsNew/versions/V0_31_2",
  "element-whatsnew-versions-v0-31-3": "WhatsNew/versions/V0_31_3",
  "element-whatsnew-versions-v0-32-0": "WhatsNew/versions/V0_32_0",
  "element-whatsnew-versions-v0-33-0": "WhatsNew/versions/V0_33_0",
  "element-whatsnew-versions-v0-33-1": "WhatsNew/versions/V0_33_1",
  "element-whatsnew-versions-v0-33-2": "WhatsNew/versions/V0_33_2",
  "element-whatsnew-versions-v0-33-3": "WhatsNew/versions/V0_33_3",
  "element-whatsnew-versions-v0-34-0": "WhatsNew/versions/V0_34_0",
  "element-whatsnew-versions-v0-35-0": "WhatsNew/versions/V0_35_0",
  "element-whatsnew-versions-v0-36-0": "WhatsNew/versions/V0_36_0",
  "element-whatsnew-versions-v0-37-0": "WhatsNew/versions/V0_37_0",
  "element-whatsnew-versions-v0-38-0": "WhatsNew/versions/V0_38_0",
  "element-whatsnew-versions-v0-39-0": "WhatsNew/versions/V0_39_0",
  "element-whatsnew-versions-v0-40-0": "WhatsNew/versions/V0_40_0",
  "element-whatsnew-versions-v0-41-0": "WhatsNew/versions/V0_41_0",
  "element-whatsnew-versions-v0-42-0": "WhatsNew/versions/V0_42_0",
}

export const fixtureIds = Object.keys(fixtureFamilies)

export default function ElementFixtures(props: { id: string }) {
  const component = () => {
    const family = fixtureFamilies[props.id]
    if (!family) return undefined
    if (family.startsWith("surface/")) return surfaceComponents[family.slice(8)]
    return familyComponents[family] ?? releaseComponents[family]
  }
  return (
    <div
      class="w-full min-w-0 min-h-full p-6 text-foreground"
      data-catalog-fixture={props.id}
    >
      <Dynamic component={component()} />
    </div>
  )
}
