/// <reference types="vite/client" />
import type { QueryClient } from "@tanstack/react-query";
import type { TRPCOptionsProxy } from "@trpc/tanstack-react-query";
import * as React from "react";
import {
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  Scripts,
  useRouterState,
} from "@tanstack/react-router";
import { TanStackRouterDevtools } from "@tanstack/react-router-devtools";

import type { AppRouter } from "@acme/api";
import { ThemeProvider, ThemeScript } from "@acme/ui/theme";
import { Toaster } from "@acme/ui/toast";

import { AppShell } from "~/component/app-shell";
import { StatusPage } from "~/component/status-page";
import { authGateQueryOptions } from "~/lib/auth-gate";
import {
  buildMetaTags,
  getAppName,
  getDefaultDescription,
} from "~/lib/metadata";
import appCss from "~/styles.css?url";

const APP_NAME = getAppName();
const APP_DESCRIPTION = getDefaultDescription();

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient;
  trpc: TRPCOptionsProxy<AppRouter>;
}>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { property: "og:site_name", content: APP_NAME },
      { name: "twitter:card", content: "summary_large_image" },
      ...buildMetaTags({
        title: APP_NAME,
        description: APP_DESCRIPTION,
      }),
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "https://aa-classic.com/favicon.ico" },
      { rel: "shortcut icon", href: "https://aa-classic.com/favicon.ico" },
    ],
  }),
  loader: async ({ context }) => {
    const viewer = await context.queryClient.fetchQuery(
      context.trpc.auth.getViewer.queryOptions(undefined, authGateQueryOptions),
    );
    // eslint-disable-next-line no-restricted-properties
    const isDevelopment = process.env.NODE_ENV === "development";

    if (viewer.canAccessMember) {
      void context.queryClient.prefetchQuery(
        context.trpc.profile.getUserData.queryOptions(),
      );
    }

    return {
      isDevelopment,
    };
  },
  component: RootComponent,
  notFoundComponent: () => <StatusPage variant="not-found" />,
});

function RootComponent() {
  return (
    <RootDocument>
      <Outlet />
    </RootDocument>
  );
}

/**
 * Thin accent bar shown while a navigation is waiting on route loaders.
 * It only appears after a short delay so instant navigations never flash.
 */
function NavigationProgress() {
  const isLoading = useRouterState({ select: (s) => s.status === "pending" });
  const [isVisible, setIsVisible] = React.useState(false);

  React.useEffect(() => {
    if (!isLoading) {
      setIsVisible(false);
      return;
    }
    const timeoutId = window.setTimeout(() => setIsVisible(true), 120);
    return () => window.clearTimeout(timeoutId);
  }, [isLoading]);

  if (!isVisible) return null;

  return (
    <div
      role="progressbar"
      aria-label="Loading page"
      className="bg-primary pointer-events-none fixed top-0 left-0 z-[60] h-0.5"
      style={{
        animation: "nav-progress 2.5s cubic-bezier(0.1, 0.7, 0.3, 1) forwards",
      }}
    />
  );
}

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <html lang="en" suppressHydrationWarning>
        <head>
          <ThemeScript />
          <HeadContent />
        </head>
        <body className="bg-sidebar text-foreground min-h-screen font-sans antialiased">
          <NavigationProgress />
          <AppShellWithLoaderData>{children}</AppShellWithLoaderData>
          <Toaster />
          <TanStackRouterDevtools position="bottom-right" />
          <Scripts />
        </body>
      </html>
    </ThemeProvider>
  );
}

function AppShellWithLoaderData({ children }: { children: React.ReactNode }) {
  const { isDevelopment } = Route.useLoaderData();
  return <AppShell isDevelopment={isDevelopment}>{children}</AppShell>;
}
