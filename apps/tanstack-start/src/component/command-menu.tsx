import { useDeferredValue, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Keyboard, LogOut, Monitor, Moon, PanelLeft, Sun } from "lucide-react";

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@acme/ui/command";
import { Dialog, DialogContent, DialogTitle } from "@acme/ui/dialog";
import { KbdGroup } from "@acme/ui/kbd";
import { useTheme } from "@acme/ui/theme";

import type { ViewerAccess } from "~/lib/navigation";
import { ItemIcon } from "~/component/item-icon";
import { canSeeNavItem, NAV_ITEMS } from "~/lib/navigation";
import { itemsAllQueryOptions } from "~/lib/static-api-client";

const MAX_ITEM_RESULTS = 8;

export function CommandMenu({
  open,
  onOpenChange,
  viewer,
  isSignedIn,
  onShowShortcuts,
  onToggleSidebar,
  onSignOut,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  viewer: ViewerAccess | undefined;
  isSignedIn: boolean;
  onShowShortcuts: () => void;
  onToggleSidebar: () => void;
  onSignOut: () => void;
}) {
  const navigate = useNavigate();
  const { setTheme } = useTheme();
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);

  const run = (action: () => void) => {
    onOpenChange(false);
    setSearch("");
    action();
  };

  const visibleNavItems = NAV_ITEMS.filter((item) =>
    canSeeNavItem(item, viewer),
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setSearch("");
      }}
    >
      <DialogContent
        className="max-w-[640px]"
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          // cmdk focuses its own input; keep Radix from focusing the first item.
          event.preventDefault();
          (event.currentTarget as HTMLElement)
            .querySelector<HTMLInputElement>("[cmdk-input]")
            ?.focus();
        }}
      >
        <DialogTitle className="sr-only">Command menu</DialogTitle>
        <Command loop>
          <CommandInput
            value={search}
            onValueChange={setSearch}
            placeholder="Type a command or search items…"
          />
          <CommandList>
            <CommandEmpty>No results.</CommandEmpty>

            {viewer?.canAccessMember ? (
              <ItemResults
                query={deferredSearch}
                onSelect={(itemId) =>
                  run(
                    () =>
                      void navigate({
                        to: "/item/$itemId",
                        params: { itemId },
                      }),
                  )
                }
              />
            ) : null}

            <CommandGroup heading="Navigation">
              {visibleNavItems.map((item) => (
                <CommandItem
                  key={item.to}
                  value={`Go to ${item.label}`}
                  keywords={item.keywords}
                  onSelect={() => run(() => void navigate({ to: item.to }))}
                >
                  <item.icon />
                  Go to {item.label}
                  <CommandShortcut>
                    <KbdGroup keys={["G", item.goKey.toUpperCase()]} sequence />
                  </CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>

            <CommandSeparator />

            <CommandGroup heading="Interface">
              <CommandItem
                value="Toggle sidebar"
                onSelect={() => run(onToggleSidebar)}
              >
                <PanelLeft />
                Toggle sidebar
                <CommandShortcut>
                  <KbdGroup keys={["["]} />
                </CommandShortcut>
              </CommandItem>
              <CommandItem
                value="Keyboard shortcuts help"
                onSelect={() => run(onShowShortcuts)}
              >
                <Keyboard />
                Keyboard shortcuts
                <CommandShortcut>
                  <KbdGroup keys={["?"]} />
                </CommandShortcut>
              </CommandItem>
              <CommandItem
                value="Theme: light"
                keywords={["appearance", "mode"]}
                onSelect={() => run(() => setTheme("light"))}
              >
                <Sun />
                Switch to light theme
              </CommandItem>
              <CommandItem
                value="Theme: dark"
                keywords={["appearance", "mode"]}
                onSelect={() => run(() => setTheme("dark"))}
              >
                <Moon />
                Switch to dark theme
              </CommandItem>
              <CommandItem
                value="Theme: system"
                keywords={["appearance", "mode", "auto"]}
                onSelect={() => run(() => setTheme("auto"))}
              >
                <Monitor />
                Use system theme
              </CommandItem>
            </CommandGroup>

            {isSignedIn ? (
              <>
                <CommandSeparator />
                <CommandGroup heading="Account">
                  <CommandItem
                    value="Sign out log out"
                    onSelect={() => run(onSignOut)}
                  >
                    <LogOut />
                    Sign out
                  </CommandItem>
                </CommandGroup>
              </>
            ) : null}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

function ItemResults({
  query,
  onSelect,
}: {
  query: string;
  onSelect: (itemId: number) => void;
}) {
  const trimmed = query.trim().toLowerCase();
  const enabled = trimmed.length >= 2;
  const { data: allItems, isLoading } = useQuery({
    ...itemsAllQueryOptions(),
    enabled,
  });

  const results = useMemo(() => {
    if (!enabled || !allItems) return [];
    const startsWith: typeof allItems = [];
    const contains: typeof allItems = [];
    for (const item of allItems) {
      // Skip internal placeholder entries such as "goblin_face01".
      if (!item.icon && item.name.includes("_")) continue;
      const name = item.name.toLowerCase();
      if (name.startsWith(trimmed)) startsWith.push(item);
      else if (name.includes(trimmed)) contains.push(item);
      if (startsWith.length >= MAX_ITEM_RESULTS) break;
    }
    return [...startsWith, ...contains].slice(0, MAX_ITEM_RESULTS);
  }, [allItems, enabled, trimmed]);

  if (!enabled) return null;

  if (isLoading) {
    return (
      <CommandGroup heading="Items">
        <CommandItem disabled value={`loading items ${trimmed}`}>
          Loading Items…
        </CommandItem>
      </CommandGroup>
    );
  }

  if (results.length === 0) return null;

  return (
    <CommandGroup heading="Items" forceMount>
      {results.map((item) => (
        <CommandItem
          key={item.id}
          // Unique value plus the query keeps cmdk's own filter from hiding
          // items we already matched.
          value={`item-${item.id} ${item.name}`}
          keywords={[trimmed]}
          onSelect={() => onSelect(item.id)}
        >
          <ItemIcon icon={item.icon} name={item.name} size="sm" />
          <span className="truncate">{item.name}</span>
          {item.category ? (
            <span className="text-muted-foreground ml-auto truncate text-xs">
              {item.category}
            </span>
          ) : null}
        </CommandItem>
      ))}
    </CommandGroup>
  );
}
