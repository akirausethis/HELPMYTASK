"use client";

import Link from "next/link";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Download, Printer } from "lucide-react";
import type { PageEstimationResult } from "@helpmytask/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

interface PreviewResponse {
  assignment: {
    id: string;
    title: string;
    paperSize: string;
    folioLayout: string;
    isDoubleSided: boolean;
    handwritingSize: string;
    lineSpacing: string;
  };
  estimation: PageEstimationResult;
}

export function AssignmentPreviewView({
  workspaceId,
  assignmentId,
}: {
  workspaceId: string;
  assignmentId: string;
}) {
  const { data, isLoading } = useQuery<PreviewResponse>({
    queryKey: ["assignment-preview", assignmentId],
    queryFn: async () => {
      const res = await fetch(`/api/assignments?assignmentId=${assignmentId}`);
      if (!res.ok) throw new Error("Failed loading folio preview");
      return res.json();
    },
  });

  const exportPdfMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/exports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "assignment_pdf",
          assignmentId,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || "Export failed");
      }
      return body as { downloadUrl: string };
    },
    onSuccess: (res) => {
      window.open(res.downloadUrl, "_blank", "noopener,noreferrer");
    },
  });

  if (isLoading || !data) {
    return <Card className="h-96 animate-pulse bg-subtle/40" />;
  }

  const { assignment, estimation } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-border-editorial pb-4 print:hidden sm:flex-row sm:items-center">
        <div>
          <Link
            href={`/workspaces/${workspaceId}/assignments/${assignmentId}`}
            className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to editor
          </Link>
          <h1 className="mt-2 font-serif text-2xl font-semibold text-ink">
            Simulated Handwritten Folio Preview
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
            <Badge tone="accent">
              Est. {estimation.estimatedPages} pages (
              {estimation.physicalSheetsNeeded} physical sheet
              {estimation.physicalSheetsNeeded === 1 ? "" : "s"})
            </Badge>
            <Badge tone="neutral">
              ~{estimation.wordsPerLine} words/line · {estimation.linesPerPage}{" "}
              lines/page
            </Badge>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => window.print()}
          >
            <Printer className="h-4 w-4" />
            Print sheets
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={exportPdfMutation.isPending}
            onClick={() => exportPdfMutation.mutate()}
          >
            <Download className="h-4 w-4" />
            {exportPdfMutation.isPending ? "Generating PDF..." : "Export PDF"}
          </Button>
        </div>
      </div>

      <p className="text-xs text-ink-muted print:hidden">
        {estimation.isEstimateDisclaimer}
      </p>

      {/* Ruled Double-Folio Sheets */}
      <div className="space-y-8 print:space-y-0">
        {estimation.pages.map((folioPage) => (
          <article
            key={folioPage.pageNumber}
            className="mx-auto max-w-[780px] rounded-lg border border-border-editorial bg-[#FCFBF7] p-8 shadow-sm print:mb-0 print:break-after-page print:border-0 print:shadow-none"
          >
            <div className="mb-3 flex items-center justify-between border-b border-red-300/60 pb-2 font-mono text-[11px] text-ink-muted">
              <span>
                {assignment.paperSize.toUpperCase()} · Page{" "}
                {folioPage.pageNumber} of {estimation.pages.length}
              </span>
              <span>
                {assignment.folioLayout === "double_folio_folded"
                  ? `Folio Leaf ${Math.ceil(folioPage.pageNumber / 2)}`
                  : "Single Sheet"}
              </span>
            </div>

            <div className="relative border-l-2 border-red-300/60 pl-5">
              {folioPage.lines.map((line) => (
                <div
                  key={line.lineNumber}
                  className="flex min-h-7 items-end border-b border-sky-200/70 pb-0.5"
                >
                  <span
                    className={
                      line.kind === "title"
                        ? "font-serif text-base font-bold text-ink"
                        : line.kind === "heading"
                        ? "font-serif text-sm font-semibold text-ink"
                        : line.kind === "reference"
                        ? "font-sans text-xs text-ink-muted"
                        : "font-serif text-sm text-ink"
                    }
                  >
                    {line.text || "\u00A0"}
                  </span>
                </div>
              ))}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
