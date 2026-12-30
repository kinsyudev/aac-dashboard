import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@acme/ui/dialog";
import { KbdGroup } from "@acme/ui/kbd";

import type { ViewerAccess } from "~/lib/navigation";
import { useModKeyLabel } from "~/lib/hotkeys";
import { canSeeNavItem, NAV_ITEMS } from "~/lib/navigation";

interface ShortcutRow {
  label: string;
  keys: string[];
  sequence?: boolean;
}

export function ShortcutsDialog({
  open,
  onOpenChange,
  viewer,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  viewer: ViewerAccess | undefined;
}) {
  const modKey = useModKeyLabel();
  const general: ShortcutRow[] = [
    { label: "Open command menu", keys: [modKey, "K"] },
    { label: "Search this page", keys: ["/"] },
    { label: "Toggle sidebar", keys: ["["] },
    { label: "Show keyboard shortcuts", keys: ["?"] },
    { label: "Leave a field or close a menu", keys: ["Esc"] },
  ];
  const navigation: ShortcutRow[] = NAV_ITEMS.filter((item) =>
    canSeeNavItem(item, viewer),
  ).map((item) => ({
    label: `Go to ${item.label}`,
    keys: ["G", item.goKey.toUpperCase()],
    sequence: true,
  }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <div className="border-b px-5 py-4">
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription className="mt-0.5">
            Press <KbdGroup keys={["?"]} /> anywhere to see this list.
          </DialogDescription>
        </div>
        <div className="flex flex-col gap-5 overflow-y-auto px-5 py-4">
          <ShortcutSection title="General" rows={general} />
          <ShortcutSection title="Navigation" rows={navigation} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ShortcutSection({
  title,
  rows,
}: {
  title: string;
  rows: ShortcutRow[];
}) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-muted-foreground pb-1 text-[11px] font-medium">
        {title}
      </h3>
      <ul className="flex flex-col">
        {rows.map((row) => (
          <li
            key={row.label}
            className="flex h-8 items-center justify-between gap-4 text-[13px]"
          >
            <span>{row.label}</span>
            <KbdGroup keys={row.keys} sequence={row.sequence} />
          </li>
        ))}
      </ul>
    </section>
  );
}
