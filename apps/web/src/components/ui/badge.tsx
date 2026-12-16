import * as React from "react";
import { cn } from "@/lib/utils";

const TONE_MAP = {
  neutral: "bg-subtle/90 text-ink-muted border-border-editorial",
  accent: "bg-accent-soft text-accent border-accent/20",
  terracotta: "bg-terracotta-soft text-terracotta border-terracotta/20",
  warning: "bg-amber-50 text-warning border-amber-200",
  danger: "bg-red-50 text-danger border-red-200",
  success: "bg-emerald-50 text-success border-emerald-200",
} as const;

export function Badge({
  tone = "neutral",
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & {
  tone?: keyof typeof TONE_MAP;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium tracking-tight",
        TONE_MAP[tone],
        className
      )}
      {...props}
    />
  );
}
