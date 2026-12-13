import { createFileRoute } from "@tanstack/solid-router";
import { DeveloperHomePage } from "@heyditto/console-features";
export const Route = createFileRoute("/")({ component: DeveloperHomePage });
