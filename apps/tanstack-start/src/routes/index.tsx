import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";

import { KbdGroup } from "@acme/ui/kbd";

import type { NavPath } from "~/lib/navigation";
import { authClient } from "~/auth/client";
import { PageShell } from "~/component/page-composition";
import { useModKeyLabel } from "~/lib/hotkeys";
import { buildMetaTags, getAppName } from "~/lib/metadata";
import { canSeeNavItem, NAV_ITEMS } from "~/lib/navigation";
import { useTRPC } from "~/lib/trpc";

const APP_NAME = getAppName();
const HOME_DESCRIPTION =
  "ArcheAge Classic crafting, simulator, profile, and shopping list tools in one place.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: buildMetaTags({ title: APP_NAME, description: HOME_DESCRIPTION }),
  }),
  component: HomePage,
});

const TOOL_DESCRIPTIONS: Partial<Record<NavPath, string>> = {
  "/craft":
    "Search recipes, inspect materials, and move straight into an item breakdown.",
  "/item":
    "Browse item data, inspect price history, and trace the recipes that make or consume each item.",
  "/trade-packs":
    "Compare trade pack routes, larder costs and turn-in rewards per labor.",
  "/costume-planner":
    "Plan costume and undergarment stat routes, expected reroll costs, and restart decisions.",
  "/simulator":
    "Model sealed craft chains and compare margins before spending labor or gold.",
  "/regrade": "Estimate regrade costs and odds before you commit scrolls.",
  "/shoplists":
    "Track ingredient runs, duplicate shared lists, and keep collaboration in one place.",
  "/profile":
    "Set proficiencies and material overrides so every result reflects your account.",
};

function HomePage() {
  const modKey = useModKeyLabel();
  const { data: session } = authClient.useSession();
  const trpc = useTRPC();
  const { data: viewer } = useQuery(trpc.auth.getViewer.queryOptions());
  const tools = NAV_ITEMS.filter(
    (item) => item.to !== "/" && canSeeNavItem(item, viewer),
  );
  // Signed-out visitors still see what the dashboard offers.
  const shownTools =
    tools.length > 0
      ? tools
      : NAV_ITEMS.filter((item) => item.access === "member");

  return (
    <PageShell layout="landing">
      <section className="flex flex-col gap-2 pt-2 sm:pt-6">
        <p className="text-muted-foreground text-[13px] font-medium">
          ArcheAge Classic Tools
        </p>
        <h1 className="max-w-lg text-xl font-semibold tracking-tight text-balance sm:text-[22px] sm:leading-tight">
          Plan crafts, compare margins, and keep your material runs organized.
        </h1>
        <p className="text-muted-foreground max-w-2xl text-sm text-pretty">
          {session
            ? `Connected as ${session.user.name}. `
            : "Sign in with Discord to access member tools and save profile pricing. "}
          Press <KbdGroup keys={[modKey, "K"]} className="align-[-2px]" /> to
          jump anywhere, or <KbdGroup keys={["?"]} className="align-[-2px]" />{" "}
          for every shortcut.
        </p>
      </section>

      <section aria-labelledby="home-tools" className="flex flex-col gap-2">
        <h2
          id="home-tools"
          className="text-muted-foreground px-3 text-[11px] font-medium"
        >
          Tools
        </h2>
        <ul className="bg-card divide-y overflow-hidden rounded-lg border shadow-xs">
          {shownTools.map((item) => (
            <li key={item.to}>
              <Link
                to={item.to}
                className="hover:bg-accent group flex items-center gap-2.5 px-3 py-1.5 transition-colors duration-100 sm:px-4"
              >
                <span className="bg-muted text-muted-foreground group-hover:text-foreground flex size-6 shrink-0 items-center justify-center rounded-md border transition-colors duration-100">
                  <item.icon className="size-3.5" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] leading-5 font-medium">
                    {item.label}
                  </span>
                  <span className="text-muted-foreground block truncate text-[12px] leading-4">
                    {TOOL_DESCRIPTIONS[item.to]}
                  </span>
                </span>
                <KbdGroup
                  keys={["G", item.goKey.toUpperCase()]}
                  sequence
                  className="hidden shrink-0 opacity-70 group-hover:opacity-100 sm:inline-flex"
                />
                <ArrowRight
                  className="text-muted-foreground size-3.5 shrink-0 transition-transform duration-100 group-hover:translate-x-0.5"
                  aria-hidden="true"
                />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </PageShell>
  );
}
