import { createMutation } from "@tanstack/solid-query";
import { Building2, Sparkles } from "lucide-solid";
import { createMemo, createSignal, Show } from "solid-js";
import {
  atLimit,
  type Company,
  companyAPI,
  queryKeys,
  tierName,
  usageLabel,
} from "@heyditto/api-client";
import { slugify } from "@heyditto/console-core";
import {
  Dialog,
  errorMessage,
  Field,
  Input,
  Notice,
  Pill,
  Segmented,
  Textarea,
  toast,
} from "@heyditto/console-ui";
import { useCompanyList, useInvalidate, useUsage } from "../hooks";

/**
 * Creating an organization. The dialog offers the three real paths:
 *  1. a brand-new team organization (plan-gated by the company entitlement),
 *  2. promoting the caller's personal org shell into a team in place,
 *  3. turning the caller's personal @handle into the organization handle.
 */
export function CreateOrgDialog(props: {
  open: boolean;
  onClose: () => void;
  onCreated: (company: Company) => void;
}) {
  const companies = useCompanyList();
  const usage = useUsage();
  const invalidate = useInvalidate();
  const [mode, setMode] = createSignal<"new" | "promote" | "handle">("new");
  const [name, setName] = createSignal("");
  const [slug, setSlug] = createSignal("");
  const [slugTouched, setSlugTouched] = createSignal(false);
  const [description, setDescription] = createSignal("");
  const [newHandle, setNewHandle] = createSignal("");
  const [kgOption, setKgOption] = createSignal<"adopt" | "empty">("adopt");

  const personal = createMemo(() =>
    companies().find((c) => c.kind === "personal" && (c.role === "owner" || c.role === "")),
  );
  const companyUsage = () => usage.companies();
  const capped = () => atLimit(companyUsage());
  const effectiveSlug = () => (slugTouched() ? slugify(slug()) : slugify(name()));

  const create = createMutation(() => ({
    mutationFn: async () => {
      switch (mode()) {
        case "promote": {
          const target = personal();
          if (!target) throw new Error("You have no personal organization to promote.");
          return companyAPI.promoteToTeam(target.id);
        }
        case "handle": {
          const result = await companyAPI.upgradeFromHandle({
            newHandle: newHandle().trim(),
            kgOption: kgOption(),
          });
          return result.company;
        }
        default:
          return companyAPI.create({
            name: name().trim(),
            slug: effectiveSlug() || undefined,
            description: description().trim() || undefined,
          });
      }
    },
    onSuccess: async (company) => {
      await invalidate(queryKeys.companies, queryKeys.entitlements);
      toast.success(`${company.name || `@${company.slug}`} is ready`);
      setName("");
      setSlug("");
      setSlugTouched(false);
      setDescription("");
      props.onCreated(company);
    },
    onError: (cause) => toast.error(errorMessage(cause)),
  }));

  const canSubmit = () => {
    if (create.isPending) return false;
    switch (mode()) {
      case "promote":
        return Boolean(personal()) && !capped();
      case "handle":
        return newHandle().trim().length >= 2 && !capped();
      default:
        return name().trim().length >= 2 && !capped();
    }
  };

  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      title="New organization"
      foot={
        <>
          <Pill tone="ghost" onClick={props.onClose}>
            Cancel
          </Pill>
          <Pill
            tone="dark"
            disabled={!canSubmit()}
            busy={create.isPending}
            data-testid="create-org-submit"
            onClick={() => create.mutate()}
          >
            <Building2 aria-hidden="true" />
            {mode() === "promote"
              ? "Upgrade to a team"
              : mode() === "handle"
                ? "Convert handle"
                : "Create organization"}
          </Pill>
        </>
      }
    >
      <Segmented
        label="How to start"
        value={mode()}
        onChange={setMode}
        options={[
          { value: "new", label: "New team" },
          ...(personal() ? [{ value: "promote" as const, label: "Upgrade personal org" }] : []),
          { value: "handle", label: "Use my @handle" },
        ]}
      />
      <Show when={capped()}>
        <Notice
          tone="coral"
          icon={<Sparkles aria-hidden="true" />}
          title="Team organizations are a plan feature"
        >
          Your {tierName(usage.tier())} plan allows {usageLabel(companyUsage()) ?? "no"} team
          organizations. Upgrade in the Ditto app to create more.
        </Notice>
      </Show>
      <Show when={mode() === "new"}>
        <Field label="Organization name">
          <Input
            value={name()}
            placeholder="Acme Inc"
            autofocus
            onInput={(event) => setName(event.currentTarget.value)}
          />
        </Field>
        <Field
          label="Handle"
          hint="Lowercase letters, digits and dashes. Members and Spaces live under @handle."
        >
          <Input
            mono
            value={slugTouched() ? slug() : effectiveSlug()}
            placeholder="acme"
            onInput={(event) => {
              setSlugTouched(true);
              setSlug(event.currentTarget.value);
            }}
          />
        </Field>
        <Field label="Description (optional)">
          <Textarea
            rows={2}
            value={description()}
            onInput={(event) => setDescription(event.currentTarget.value)}
          />
        </Field>
      </Show>
      <Show when={mode() === "promote"}>
        <p>
          Your personal organization <strong>@{personal()?.slug}</strong> becomes a team
          organization in place. Its handle, Spaces, apps and keys stay exactly where they are;
          members, invites and domains unlock.
        </p>
      </Show>
      <Show when={mode() === "handle"}>
        <p>
          Your personal @handle becomes the organization handle, and you pick a new personal handle.
          Useful when a person already publishes under a name that should belong to the team.
        </p>
        <Field label="Your new personal handle">
          <Input
            mono
            value={newHandle()}
            placeholder="pat_acme"
            onInput={(event) => setNewHandle(event.currentTarget.value)}
          />
        </Field>
        <Segmented
          label="Company graph"
          value={kgOption()}
          onChange={setKgOption}
          options={[
            { value: "adopt", label: "Adopt my main memory (keeps subscribers)" },
            { value: "empty", label: "Start an empty space" },
          ]}
        />
      </Show>
    </Dialog>
  );
}
