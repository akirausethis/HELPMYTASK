import * as React from "react";
import { cn } from "@/lib/utils";

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      "flex min-h-11 w-full rounded-xl border border-border-editorial bg-surface px-3.5 py-2.5 text-[max(1rem,0.9375rem)] text-ink shadow-[inset_0_1px_2px_rgba(23,22,20,0.03)] transition-colors placeholder:text-ink-muted/65 hover:border-ink/25 focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent/25 aria-[invalid=true]:border-danger aria-[invalid=true]:focus-visible:outline-danger/25 disabled:cursor-not-allowed disabled:bg-subtle/50 disabled:opacity-60",
      className
    )}
    {...props}
  />
));
Input.displayName = "Input";

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      "flex min-h-24 w-full rounded-xl border border-border-editorial bg-surface px-3.5 py-2.5 text-[max(1rem,0.9375rem)] leading-relaxed text-ink shadow-[inset_0_1px_2px_rgba(23,22,20,0.03)] transition-colors placeholder:text-ink-muted/65 hover:border-ink/25 focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent/25 aria-[invalid=true]:border-danger disabled:cursor-not-allowed disabled:bg-subtle/50 disabled:opacity-60",
      className
    )}
    {...props}
  />
));
Textarea.displayName = "Textarea";

export function Label({
  className,
  ...props
}: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn("block text-sm font-semibold text-ink", className)}
      {...props}
    />
  );
}
