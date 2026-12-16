import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-xl text-sm font-semibold tracking-[-0.01em] transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-50 cursor-pointer active:translate-y-[0.5px]",
  {
    variants: {
      variant: {
        primary:
          "bg-accent text-white hover:bg-accent-hover shadow-[0_1px_2px_rgba(17,47,36,0.22),0_4px_12px_-4px_rgba(22,68,52,0.35)]",
        secondary:
          "bg-surface text-ink border border-border-editorial hover:border-ink/25 hover:bg-subtle/60 shadow-[0_1px_2px_rgba(23,22,20,0.04)]",
        ghost: "text-ink-muted hover:bg-subtle hover:text-ink",
        danger:
          "bg-danger text-white hover:bg-red-800 shadow-[0_1px_2px_rgba(185,28,28,0.2)]",
        terracotta:
          "bg-terracotta text-white hover:bg-[#9c4c28] shadow-[0_1px_2px_rgba(184,93,52,0.22)]",
      },
      size: {
        sm: "min-h-9 px-3.5 py-1.5 text-xs",
        md: "min-h-10 px-4 py-2 text-sm",
        lg: "min-h-12 px-6 py-3 text-base",
        icon: "h-9 w-9 p-0",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
);
Button.displayName = "Button";
