interface SummaryOutput {
  title?: string;
  summary?: string;
}

interface StepContext {
  summarize?: SummaryOutput | string | null;
}

function parseSummary(raw: StepContext["summarize"]): SummaryOutput {
  if (typeof raw === "string") {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(raw.slice(start, end + 1)) as SummaryOutput;
    }
    return { title: "Weekly topic watch", summary: raw };
  }
  return raw ?? {};
}

export default function deliver(context: StepContext) {
  const brief = parseSummary(context.summarize);
  const title = brief.title ?? "Weekly topic watch";
  const body = brief.summary ?? "No updates found this week.";

  tools.save_memory({
    content: `${title}\n\n${body}`,
    source_context: "weekly-topic-watch",
  });
  tools.notify_me({ title, body, severity: "info" });

  return { delivered: true, title };
}
