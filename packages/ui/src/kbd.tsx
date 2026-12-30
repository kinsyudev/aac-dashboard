import type * as React from "react";

import { cn } from "@acme/ui";

/** A keyboard key hint, e.g. <Kbd>⌘</Kbd><Kbd>K</Kbd>. */
export function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "bg-muted text-muted-foreground inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border px-1 font-sans text-[11px] leading-none font-medium tabular-nums select-none",
        className,
      )}
      {...props}
    />
  );
}

/** Several keys shown as a group, optionally joined by "then" for sequences. */
export function KbdGroup({
  keys,
  sequence = false,
  className,
}: {
  keys: readonly string[];
  sequence?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      {keys.map((key, index) => (
        <span
          key={`${key}-${index}`}
          className="inline-flex items-center gap-1"
        >
          {sequence && index > 0 ? (
            <span className="text-muted-foreground text-[11px]">then</span>
          ) : null}
          <Kbd>{key}</Kbd>
        </span>
      ))}
    </span>
  );
}
