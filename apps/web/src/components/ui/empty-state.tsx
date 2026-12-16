import type { ReactNode } from "react";
import { Card, CardContent } from "./card";

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <Card className="border-dashed bg-surface/75 shadow-none">
      <CardContent className="flex flex-col items-center justify-center px-6 py-14 text-center">
        <div className="mb-4 flex h-13 w-13 items-center justify-center rounded-2xl border border-border-editorial bg-canvas text-accent shadow-xs">
          {icon}
        </div>
        <h3 className="font-serif text-2xl font-semibold tracking-tight text-ink">
          {title}
        </h3>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-ink-muted">
          {description}
        </p>
        {action ? <div className="mt-6">{action}</div> : null}
      </CardContent>
    </Card>
  );
}
