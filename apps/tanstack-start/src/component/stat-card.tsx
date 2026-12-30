import type { ReactNode } from "react";

import { Metric } from "~/component/metric";

export function StatCard({
  label,
  value,
  detail,
  variant,
  className,
}: {
  label: string;
  value: string;
  detail?: ReactNode;
  variant?: "positive" | "negative" | "neutral";
  className?: string;
}) {
  return (
    <Metric
      label={label}
      value={value}
      detail={detail}
      className={className}
      tone={
        variant === "positive"
          ? "success"
          : variant === "negative"
            ? "destructive"
            : undefined
      }
    />
  );
}
