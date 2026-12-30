import type { ReactNode } from "react";

import { cn } from "@acme/ui";

type InlineStateKind =
  | "loading"
  | "empty"
  | "unavailable"
  | "incomplete"
  | "warning"
  | "error";

const kindClasses: Record<InlineStateKind, string> = {
  loading: "text-muted-foreground",
  empty: "text-muted-foreground border-dashed",
  unavailable: "text-muted-foreground border-dashed",
  incomplete:
    "border-amber-500/25 bg-amber-500/8 text-amber-700 dark:text-amber-300",
  warning:
    "border-amber-500/25 bg-amber-500/8 text-amber-700 dark:text-amber-300",
  error: "border-destructive/25 bg-destructive/8 text-destructive",
};

export function InlineState({
  kind,
  title,
  children,
  action,
  className,
}: {
  kind: InlineStateKind;
  title?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const isError = kind === "error";
  const announces = isError || kind === "loading" || kind === "incomplete";

  return (
    <div
      role={isError ? "alert" : announces ? "status" : undefined}
      aria-live={announces && !isError ? "polite" : undefined}
      className={cn(
        "flex flex-col gap-2 rounded-md border px-3 py-2 text-[12.5px] sm:flex-row sm:items-center sm:justify-between",
        kindClasses[kind],
        className,
      )}
    >
      <div>
        {title ? <p className="font-medium">{title}</p> : null}
        <div>{children}</div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
