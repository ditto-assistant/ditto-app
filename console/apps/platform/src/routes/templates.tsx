import { createFileRoute } from "@tanstack/solid-router";
import { OnboardingTemplatesPage } from "@heyditto/console-features";
export const Route = createFileRoute("/templates")({ component: OnboardingTemplatesPage });
