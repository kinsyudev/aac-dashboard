import type { ReactNode } from "react";

import { cn } from "@acme/ui";

export type SemanticTone =
  | "success"
  | "warning"
  | "destructive"
  | "muted"
  | "incomplete";

const toneClasses: Record<SemanticTone, string> = {
  success: "text-green-600 dark:text-green-400",
  warning: "text-amber-700 dark:text-amber-300",
  destructive: "text-destructive",
  muted: "text-muted-foreground",
  incomplete: "text-amber-700 dark:text-amber-300",
};

export function Metric({
  label,
  value,
  detail,
  help,
  tone,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  detail?: ReactNode;
  help?: ReactNode;
  tone?: SemanticTone;
  className?: string;
}) {
  return (
    <div className={cn("bg-card rounded-lg border px-3 py-2.5", className)}>
      <div className="text-muted-foreground flex items-center gap-1 text-[11.5px]">
        <span>{label}</span>
        {help}
      </div>
      <p
        className={cn(
          "mt-0.5 text-[15px] font-medium tracking-tight tabular-nums",
          tone ? toneClasses[tone] : undefined,
        )}
      >
        {value}
      </p>
      {detail ? (
        <p className="text-muted-foreground mt-0.5 text-[11.5px]">{detail}</p>
      ) : null}
    </div>
  );
}

export function MetricGrid({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-2",
        className,
      )}
    >
      {children}
    </div>
  );
}
