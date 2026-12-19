import { Check, Clipboard } from "lucide-solid";
import { createSignal, type JSX, Show } from "solid-js";
import { IconButton } from "./primitives";
import { toast } from "./toast";

export async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    // Fallback for non-secure contexts.
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

export function CopyButton(props: { value: string; label: string; size?: "sm" | "md" }) {
  const [copied, setCopied] = createSignal(false);
  const copy = async () => {
    const ok = await copyText(props.value);
    if (!ok) {
      toast.error("Copy failed");
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };
  return (
    <IconButton
      label={copied() ? "Copied" : `Copy ${props.label}`}
      size={props.size}
      onClick={() => void copy()}
    >
      <Show when={copied()} fallback={<Clipboard aria-hidden="true" />}>
        <Check aria-hidden="true" />
      </Show>
    </IconButton>
  );
}

export function CodeBlock(props: { title: string; code: string; children?: JSX.Element }) {
  return (
    <div class="code">
      <div class="code-head">
        <span>{props.title}</span>
        <CopyButton value={props.code} label={props.title} size="sm" />
      </div>
      <pre>
        <code>{props.children ?? props.code}</code>
      </pre>
    </div>
  );
}

export function URLLine(props: { method?: string; url: string; label?: string }) {
  return (
    <div class="url-line">
      <span class="method">{props.method ?? "POST"}</span>
      <code>{props.url}</code>
      <CopyButton value={props.url} label={props.label ?? "URL"} size="sm" />
    </div>
  );
}

/** One-time secret display: shown after minting, never again. */
export function SecretReveal(props: {
  secret: string;
  title?: string;
  note?: string;
  onDismiss?: () => void;
}) {
  return (
    <div class="secret" role="status">
      <div class="lead">
        <strong>{props.title ?? "Copy this key now"}</strong>
        <span class="muted">
          {props.note ?? "It won't be shown again. Store it in a secret manager."}
        </span>
      </div>
      <code>{props.secret}</code>
      <div class="cluster">
        <CopyButton value={props.secret} label="secret" />
        <Show when={props.onDismiss}>
          <button type="button" class="text-link" onClick={props.onDismiss}>
            Done
          </button>
        </Show>
      </div>
    </div>
  );
}
