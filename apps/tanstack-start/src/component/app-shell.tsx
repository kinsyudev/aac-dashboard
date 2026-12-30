import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import {
  Check,
  ChevronDown,
  Keyboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  PanelLeft,
  Search,
  Sun,
  UserCog,
} from "lucide-react";

import { cn } from "@acme/ui";
import { Button } from "@acme/ui/button";
import { Dialog, DialogTitle, SheetContent } from "@acme/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@acme/ui/dropdown-menu";
import { Kbd, KbdGroup } from "@acme/ui/kbd";
import { useTheme } from "@acme/ui/theme";

import type { NavItem, ViewerAccess } from "~/lib/navigation";
import { authClient } from "~/auth/client";
import { CommandMenu } from "~/component/command-menu";
import { ShortcutsDialog } from "~/component/shortcuts-dialog";
import { authGateQueryOptions } from "~/lib/auth-gate";
import {
  focusPageSearch,
  useGlobalHotkeys,
  useModKeyLabel,
} from "~/lib/hotkeys";
import { canSeeNavItem, isNavItemActive, NAV_ITEMS } from "~/lib/navigation";
import { useTRPC } from "~/lib/trpc";

const SIDEBAR_STORAGE_KEY = "sidebar-collapsed";

const NAV_GROUP_LABELS: Record<NavItem["group"], string | null> = {
  workspace: null,
  tools: "Tools",
  admin: "Admin",
  account: "Account",
};

export function AppShell({
  isDevelopment,
  children,
}: {
  isDevelopment: boolean;
  children: React.ReactNode;
}) {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { data: viewer } = useQuery(trpc.auth.getViewer.queryOptions());
  const { data: realSession } = authClient.useSession();

  const [collapsed, setCollapsed] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [commandOpen, setCommandOpen] = React.useState(false);
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false);

  React.useEffect(() => {
    setCollapsed(localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1");
  }, []);

  // Close the mobile drawer whenever the route changes.
  React.useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  const toggleSidebar = React.useCallback(() => {
    if (window.matchMedia("(min-width: 1024px)").matches) {
      setCollapsed((value) => {
        const next = !value;
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
        return next;
      });
    } else {
      setMobileOpen((value) => !value);
    }
  }, []);

  const signOut = React.useCallback(async () => {
    await authClient.signOut();
    // A full load drops every cached access check along with the session.
    window.location.assign("/");
  }, []);

  useWarmToolRoutes(viewer);

  useGlobalHotkeys({
    onCommandMenu: () => {
      setShortcutsOpen(false);
      setCommandOpen((value) => !value);
    },
    onShortcutsHelp: () => setShortcutsOpen((value) => !value),
    onToggleSidebar: toggleSidebar,
    onFocusSearch: () => {
      if (!focusPageSearch()) setCommandOpen(true);
    },
    onGoTo: (key) => {
      const target = NAV_ITEMS.find(
        (item) => item.goKey === key && canSeeNavItem(item, viewer),
      );
      if (!target) return false;
      void navigate({ to: target.to });
      return true;
    },
    isSuspended: () =>
      commandOpen ||
      shortcutsOpen ||
      document.querySelector("[role=dialog], [role=menu]") !== null,
  });

  const sidebar = (
    <SidebarContents
      viewer={viewer}
      pathname={pathname}
      isDevelopment={isDevelopment}
      onOpenCommandMenu={() => setCommandOpen(true)}
      onShowShortcuts={() => setShortcutsOpen(true)}
      onToggleSidebar={toggleSidebar}
      onSignOut={() => void signOut()}
    />
  );

  return (
    <div className="bg-sidebar text-foreground flex min-h-dvh">
      {/* Desktop sidebar */}
      <aside
        aria-label="Primary"
        className={cn(
          "sticky top-0 hidden h-dvh w-[220px] shrink-0 flex-col lg:flex",
          collapsed && "lg:hidden",
        )}
      >
        {sidebar}
      </aside>

      {/* Mobile drawer */}
      <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="bg-sidebar lg:hidden"
          overlayClassName="lg:hidden"
        >
          <DialogTitle className="sr-only">Navigation</DialogTitle>
          {sidebar}
        </SheetContent>
      </Dialog>

      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col lg:py-2 lg:pr-2",
          collapsed && "lg:pl-2",
        )}
      >
        <div className="bg-background flex min-h-dvh min-w-0 flex-1 flex-col lg:min-h-[calc(100dvh-1rem)] lg:rounded-lg lg:border lg:shadow-xs">
          <TopBar
            collapsed={collapsed}
            viewer={viewer}
            pathname={pathname}
            onOpenMenu={() => setMobileOpen(true)}
            onToggleSidebar={toggleSidebar}
            onOpenCommandMenu={() => setCommandOpen(true)}
          />
          <div className="min-w-0 flex-1">{children}</div>
        </div>
      </div>

      <CommandMenu
        open={commandOpen}
        onOpenChange={setCommandOpen}
        viewer={viewer}
        isSignedIn={Boolean(realSession)}
        onShowShortcuts={() => setShortcutsOpen(true)}
        onToggleSidebar={toggleSidebar}
        onSignOut={() => void signOut()}
      />
      <ShortcutsDialog
        open={shortcutsOpen}
        onOpenChange={setShortcutsOpen}
        viewer={viewer}
      />
    </div>
  );
}

/**
 * Once the browser is idle, download the code for every Tool the viewer can
 * open, so the first visit to a Tool only waits on its own data.
 */
function useWarmToolRoutes(viewer: ViewerAccess | undefined) {
  const router = useRouter();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const canMember = viewer?.canAccessMember ?? false;
  const canAdmin = viewer?.canAccessAdmin ?? false;

  React.useEffect(() => {
    if (!canMember && !canAdmin) return;
    const targets = NAV_ITEMS.filter((item) =>
      canSeeNavItem(item, {
        canAccessMember: canMember,
        canAccessAdmin: canAdmin,
      }),
    ).map((item) => item.to);

    const warm = () => {
      // Seed the access checks that Tool layouts run before rendering.
      if (canMember) {
        void queryClient.prefetchQuery(
          trpc.auth.requireMember.queryOptions(undefined, authGateQueryOptions),
        );
      }
      if (canAdmin) {
        void queryClient.prefetchQuery(
          trpc.auth.requireAdmin.queryOptions(undefined, authGateQueryOptions),
        );
      }
      for (const to of targets) {
        for (const match of router.matchRoutes(to, {})) {
          const route = router.looseRoutesById[match.routeId];
          if (route) void router.loadRouteChunk(route).catch(() => undefined);
        }
      }
    };

    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(warm, { timeout: 3000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(warm, 1500);
    return () => clearTimeout(id);
  }, [router, trpc, queryClient, canMember, canAdmin]);
}

/** Slim header: always present on small screens, and on desktop only while the sidebar is hidden. */
function TopBar({
  collapsed,
  viewer,
  pathname,
  onOpenMenu,
  onToggleSidebar,
  onOpenCommandMenu,
}: {
  collapsed: boolean;
  viewer: ViewerAccess | undefined;
  pathname: string;
  onOpenMenu: () => void;
  onToggleSidebar: () => void;
  onOpenCommandMenu: () => void;
}) {
  const current = NAV_ITEMS.find(
    (item) => canSeeNavItem(item, viewer) && isNavItemActive(item, pathname),
  );

  return (
    <div
      className={cn(
        "bg-background/85 sticky top-0 z-30 flex h-9 items-center gap-2 border-b px-2 backdrop-blur lg:hidden",
        collapsed && "lg:static lg:flex lg:rounded-t-lg lg:bg-transparent",
      )}
    >
      <Button
        variant="ghost"
        size="icon"
        className="size-7 lg:hidden"
        aria-label="Open navigation"
        onClick={onOpenMenu}
      >
        <Menu />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="hidden size-7 lg:inline-flex"
        aria-label="Show sidebar"
        title="Show sidebar ["
        onClick={onToggleSidebar}
      >
        <PanelLeft />
      </Button>
      <div className="flex min-w-0 items-center gap-2 text-[13px]">
        {current ? (
          <>
            <current.icon className="text-muted-foreground size-3.5 shrink-0" />
            <span className="truncate font-medium">{current.label}</span>
          </>
        ) : (
          <span className="font-medium">AAC Dashboard</span>
        )}
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="ml-auto size-7"
        aria-label="Open command menu"
        onClick={onOpenCommandMenu}
      >
        <Search />
      </Button>
    </div>
  );
}

function SidebarContents({
  viewer,
  pathname,
  isDevelopment,
  onOpenCommandMenu,
  onShowShortcuts,
  onToggleSidebar,
  onSignOut,
}: {
  viewer: (ViewerAccess & { isImpersonating?: boolean }) | undefined;
  pathname: string;
  isDevelopment: boolean;
  onOpenCommandMenu: () => void;
  onShowShortcuts: () => void;
  onToggleSidebar: () => void;
  onSignOut: () => void;
}) {
  const modKey = useModKeyLabel();
  const visibleItems = NAV_ITEMS.filter((item) => canSeeNavItem(item, viewer));
  const groups = (["workspace", "tools", "admin", "account"] as const)
    .map((group) => ({
      group,
      items: visibleItems.filter((item) => item.group === group),
    }))
    .filter((entry) => entry.items.length > 0);

  return (
    <div className="flex h-full min-h-0 flex-col gap-0.5 px-2 py-2">
      <div className="flex items-center gap-1">
        <Link
          to="/"
          className="hover:bg-sidebar-accent flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 transition-colors duration-100"
        >
          <span className="bg-primary text-primary-foreground flex size-[18px] shrink-0 items-center justify-center rounded-[4px] text-[10px] font-semibold">
            A
          </span>
          <span className="truncate text-[13px] font-semibold">
            AAC Dashboard
          </span>
        </Link>
        <Button
          variant="ghost"
          size="icon"
          className="hidden size-7 lg:inline-flex"
          aria-label="Hide sidebar"
          title="Hide sidebar ["
          onClick={onToggleSidebar}
        >
          <PanelLeft />
        </Button>
      </div>

      <button
        type="button"
        onClick={onOpenCommandMenu}
        className="text-muted-foreground hover:text-foreground bg-background/60 hover:bg-background mt-1 mb-2 flex h-[26px] items-center gap-2 rounded-md border px-2 text-[12px] shadow-xs transition-colors duration-100"
      >
        <Search className="size-3.5" aria-hidden="true" />
        <span className="flex-1 text-left">Search…</span>
        <KbdGroup keys={[modKey, "K"]} className="max-lg:hidden" />
      </button>

      <nav className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto">
        {groups.map(({ group, items }) => (
          <div key={group} className="flex flex-col gap-px">
            {NAV_GROUP_LABELS[group] ? (
              <p className="text-muted-foreground px-2 pb-0.5 text-[11px] font-medium">
                {NAV_GROUP_LABELS[group]}
              </p>
            ) : null}
            {items.map((item) => (
              <SidebarLink
                key={item.to}
                item={item}
                active={isNavItemActive(item, pathname)}
              />
            ))}
          </div>
        ))}
      </nav>

      <div className="flex flex-col gap-1 pt-2">
        <button
          type="button"
          onClick={onShowShortcuts}
          className="text-muted-foreground hover:text-foreground hover:bg-sidebar-accent flex h-6 items-center gap-2 rounded-md px-2 text-[12px] transition-colors duration-100"
        >
          <Keyboard className="size-3.5" aria-hidden="true" />
          <span className="flex-1 text-left">Keyboard shortcuts</span>
          <Kbd>?</Kbd>
        </button>
        <UserMenu isDevelopment={isDevelopment} onSignOut={onSignOut} />
      </div>
    </div>
  );
}

function SidebarLink({ item, active }: { item: NavItem; active: boolean }) {
  return (
    <Link
      to={item.to}
      title={`${item.label}  ·  G then ${item.goKey.toUpperCase()}`}
      aria-current={active ? "page" : undefined}
      className={cn(
        "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground group flex h-6 items-center gap-2 rounded-[5px] px-2 text-[13px] font-medium transition-colors duration-100",
        active && "bg-sidebar-accent text-sidebar-accent-foreground",
      )}
    >
      <item.icon
        className={cn(
          "text-muted-foreground size-3.5 shrink-0",
          active && "text-foreground",
        )}
        aria-hidden="true"
      />
      <span className="truncate">{item.label}</span>
    </Link>
  );
}

function UserMenu({
  isDevelopment,
  onSignOut,
}: {
  isDevelopment: boolean;
  onSignOut: () => void;
}) {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { data: realSession } = authClient.useSession();
  const { data: viewer } = useQuery(trpc.auth.getViewer.queryOptions());
  const { data: effectiveSession } = useQuery(
    trpc.auth.getSession.queryOptions(),
  );
  const { themeMode, setTheme } = useTheme();
  const [isSigningIn, setIsSigningIn] = React.useState(false);

  if (!realSession) {
    return (
      <Button
        className="w-full"
        loading={isSigningIn}
        loadingText="Signing in…"
        onClick={async () => {
          setIsSigningIn(true);
          try {
            const result = await authClient.signIn.social({
              provider: "discord",
              callbackURL: pathname,
            });
            if (!result.data?.url) {
              throw new Error("No URL returned from signInSocial");
            }
            await navigate({ href: result.data.url, replace: true });
          } finally {
            setIsSigningIn(false);
          }
        }}
      >
        Sign in with Discord
      </Button>
    );
  }

  let accessLabel = "Connected with Discord";
  if (viewer?.isBypass) accessLabel = "Allowlisted access";
  else if (viewer?.effectiveRole === "admin") accessLabel = "Admin access";
  else if (viewer?.effectiveRole === "member") accessLabel = "Member access";

  const displaySession = effectiveSession ?? realSession;
  const name = displaySession.user.name;

  return (
    <div className="flex flex-col gap-1">
      {isDevelopment ? (
        <DevImpersonationMenu
          actorUserId={realSession.user.id}
          currentUserId={displaySession.user.id}
          isImpersonating={viewer?.isImpersonating ?? false}
        />
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent flex h-8 w-full items-center gap-2 rounded-md px-1.5 text-left transition-colors duration-100 outline-none"
          >
            {displaySession.user.image ? (
              <img
                src={displaySession.user.image}
                alt=""
                className="size-5 shrink-0 rounded-full object-cover"
              />
            ) : (
              <span className="bg-muted flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold">
                {name.slice(0, 1).toUpperCase()}
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium">
                {name}
              </span>
              <span className="text-muted-foreground block truncate text-[11px] leading-tight">
                {viewer?.isImpersonating ? "Impersonating" : accessLabel}
              </span>
            </span>
            <ChevronDown
              className="text-muted-foreground size-3.5 shrink-0"
              aria-hidden="true"
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-56">
          <DropdownMenuLabel className="text-muted-foreground text-[11px] font-medium">
            Theme
          </DropdownMenuLabel>
          {(
            [
              ["light", "Light", Sun],
              ["dark", "Dark", Moon],
              ["auto", "System", Monitor],
            ] as const
          ).map(([mode, label, Icon]) => (
            <DropdownMenuItem key={mode} onSelect={() => setTheme(mode)}>
              <Icon />
              {label}
              {themeMode === mode ? (
                <Check className="ml-auto size-3.5" aria-label="Selected" />
              ) : null}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link to="/profile">
              <UserCog />
              Profile
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onSignOut}>
            <LogOut />
            Sign out
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <p className="text-muted-foreground px-2 py-1 text-[11px]">
            Made by kinsyu
          </p>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

interface DevImpersonationResponse {
  actorUserId: string;
  currentImpersonatedUserId: string | null;
  users: {
    id: string;
    name: string;
    image: string | null;
    role: "member" | "admin" | null;
    discordAccountId: string | null;
  }[];
}

function DevImpersonationMenu({
  actorUserId,
  currentUserId,
  isImpersonating,
}: {
  actorUserId: string;
  currentUserId: string;
  isImpersonating: boolean;
}) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery<DevImpersonationResponse>({
    queryKey: ["dev-impersonation-users"],
    queryFn: async () => {
      const response = await fetch("/api/dev/impersonation", {
        credentials: "include",
      });

      if (!response.ok) {
        throw new Error("Failed to load impersonation users");
      }

      return (await response.json()) as DevImpersonationResponse;
    },
    staleTime: 30_000,
  });

  const clearImpersonation = async () => {
    await fetch("/api/dev/impersonation", {
      method: "DELETE",
      credentials: "include",
    });
    await queryClient.invalidateQueries({
      queryKey: ["dev-impersonation-users"],
    });
    window.location.reload();
  };

  const switchUser = async (userId: string) => {
    if (userId === actorUserId) {
      await clearImpersonation();
      return;
    }

    await fetch("/api/dev/impersonation", {
      method: "POST",
      credentials: "include",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({ userId }),
    });
    await queryClient.invalidateQueries({
      queryKey: ["dev-impersonation-users"],
    });
    window.location.reload();
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="w-full justify-start">
          <UserCog />
          {isImpersonating ? "Impersonating" : "Impersonate"}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-80">
        <DropdownMenuLabel>Development only</DropdownMenuLabel>
        <DropdownMenuLabel className="text-muted-foreground font-normal">
          Switch the effective server user for local testing.
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {isImpersonating ? (
          <DropdownMenuItem onSelect={() => void clearImpersonation()}>
            Stop impersonating
          </DropdownMenuItem>
        ) : null}
        {isLoading ? (
          <DropdownMenuItem disabled>Loading users...</DropdownMenuItem>
        ) : (
          <DropdownMenuRadioGroup
            value={currentUserId}
            onValueChange={(value) => void switchUser(value)}
          >
            {data?.users.map((item) => {
              const isActor = item.id === actorUserId;
              const suffix = item.role ? ` (${item.role})` : "";

              return (
                <DropdownMenuRadioItem key={item.id} value={item.id}>
                  {isActor ? `You: ${item.name}` : item.name}
                  {suffix}
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
