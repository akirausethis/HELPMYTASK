"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface DocumentPageItem {
  id: string;
  pageNumber: number;
  extractionMethod: "native_text" | "ocr" | "hybrid" | "unreadable";
  isScanned: boolean;
  rawText: string;
  normalizedText: string;
  charCount: number;
  confidenceScore: number | null;
  tables: Array<{ rows?: string[][]; markdown?: string }>;
  warnings: string[];
  previewUrl: string | null;
}

interface DocumentDetailResponse {
  document: {
    id: string;
    workspaceId: string;
    title: string;
    originalFilename: string;
    fileSizeBytes: number;
    pageCount: number | null;
    detectedLanguage: string | null;
    ingestionStatus: string;
    progressPct?: number | null;
    ocrPagesCount: number;
    errorCode: string | null;
    errorMessage: string | null;
    pdfSignedUrl: string | null;
    createdAt: string;
    updatedAt: string;
  };
  pages: DocumentPageItem[];
}

const PROCESSING_STATUSES = new Set([
  "uploading",
  "uploaded",
  "extracting",
  "ocr_running",
  "chunking",
  "embedding",
  "understanding",
]);

export function DocumentViewer({
  workspaceId,
  documentId,
  initialPage = 1,
}: {
  workspaceId: string;
  documentId: string;
  initialPage?: number;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [selectedPage, setSelectedPage] = useState(initialPage);
  const [textMode, setTextMode] = useState<"normalized" | "raw">("normalized");

  const { data, isLoading, isError, error } = useQuery<DocumentDetailResponse>({
    queryKey: ["document", documentId],
    queryFn: async () => {
      const res = await fetch(`/api/documents/${documentId}`);
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Failed to load document");
      }
      return res.json();
    },
    refetchInterval: (query) => {
      const status = query.state.data?.document.ingestionStatus;
      return status && PROCESSING_STATUSES.has(status) ? 3000 : false;
    },
  });

  const retryMutation = useMutation({
    mutationFn: async (action: "retry" | "cancel") => {
      const res = await fetch(`/api/documents/${documentId}/processing`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Action failed");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["document", documentId] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/documents/${documentId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Delete failed");
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["documents", workspaceId] });
      router.push(`/workspaces/${workspaceId}`);
    },
  });

  if (isLoading) {
    return <Card className="h-96 animate-pulse bg-subtle/40" />;
  }

  if (isError || !data) {
    return (
      <Card className="border-red-200 bg-red-50">
        <CardContent className="p-6 text-sm text-danger">
          {(error as Error)?.message || "Document could not be loaded."}
        </CardContent>
      </Card>
    );
  }

  const { document: doc, pages } = data;
  const activePage =
    pages.find((p) => p.pageNumber === selectedPage) ?? pages[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-border-editorial pb-5 md:flex-row md:items-start">
        <div>
          <Link
            href={`/workspaces/${workspaceId}`}
            className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to workspace
          </Link>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Badge
              tone={
                doc.ingestionStatus === "ready"
                  ? "success"
                  : doc.ingestionStatus === "failed"
                  ? "danger"
                  : "accent"
              }
            >
              {doc.ingestionStatus}
            </Badge>
            {doc.detectedLanguage ? (
              <Badge tone="neutral">{doc.detectedLanguage.toUpperCase()}</Badge>
            ) : null}
            {doc.pageCount ? (
              <Badge tone="neutral">{doc.pageCount} pages</Badge>
            ) : null}
            {doc.ocrPagesCount > 0 ? (
              <Badge tone="warning">{doc.ocrPagesCount} OCR pages</Badge>
            ) : null}
          </div>
          <h1 className="mt-2 font-serif text-3xl font-semibold text-ink">
            {doc.title}
          </h1>
          <p className="mt-1 font-mono text-xs text-ink-muted">
            {doc.originalFilename} ·{" "}
            {(doc.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {doc.pdfSignedUrl ? (
            <a
              href={doc.pdfSignedUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-editorial bg-surface px-3 text-xs font-medium text-ink hover:bg-subtle"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Original PDF
            </a>
          ) : null}
          <Link
            href={`/workspaces/${workspaceId}/upload?replace=${doc.id}`}
            className="inline-flex h-8 items-center rounded-lg border border-border-editorial bg-surface px-3 text-xs font-medium text-ink hover:bg-subtle"
          >
            Replace PDF
          </Link>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={retryMutation.isPending}
            onClick={() => retryMutation.mutate("retry")}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reprocess
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            disabled={deleteMutation.isPending}
            onClick={() => deleteMutation.mutate()}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </Button>
        </div>
      </div>

      {doc.ingestionStatus === "failed" && doc.errorMessage ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-danger"
        >
          <div>
            <p className="font-semibold">
              Processing failed ({doc.errorCode || "ERROR"})
            </p>
            <p className="mt-1">{doc.errorMessage}</p>
          </div>
          <Button
            type="button"
            size="sm"
            className="shrink-0 whitespace-nowrap"
            onClick={() => retryMutation.mutate("retry")}
          >
            Retry job
          </Button>
        </div>
      ) : null}

      {PROCESSING_STATUSES.has(doc.ingestionStatus) ? (
        <div className="space-y-2.5 rounded-2xl border border-accent/25 bg-accent-soft/65 px-4 py-3.5 text-sm text-accent">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold">
                Processing stage:{" "}
                <span className="font-mono">{doc.ingestionStatus}</span>
                {typeof doc.progressPct === "number"
                  ? ` · ${doc.progressPct}%`
                  : ""}
              </p>
              <p className="mt-0.5 text-xs text-ink-muted">
                {doc.ingestionStatus === "ocr_running"
                  ? "Running parallel batched OCR (6 pages/batch) across scanned pages. Pages and extracted text appear live below."
                  : "Extracting pages and preparing source-grounded chunks..."}
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              disabled={retryMutation.isPending}
              onClick={() => retryMutation.mutate("retry")}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Restart extraction
            </Button>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-accent/15">
            <div
              className="h-full rounded-full bg-accent transition-all duration-500"
              style={{
                width: `${Math.max(8, Math.min(100, doc.progressPct ?? 15))}%`,
              }}
            />
          </div>
        </div>
      ) : null}

      {pages.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-ink-muted">
            {PROCESSING_STATUSES.has(doc.ingestionStatus)
              ? `Document is currently in stage "${doc.ingestionStatus}". Extracted pages will appear here automatically.`
              : "No extracted pages stored yet. Click Reprocess if the upload has finished."}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-editorial bg-surface px-4 py-3">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!activePage || activePage.pageNumber <= 1}
                onClick={() =>
                  setSelectedPage((p) => Math.max(1, p - 1))
                }
              >
                <ChevronLeft className="h-4 w-4" />
                Prev
              </Button>
              <span className="font-mono text-xs text-ink">
                Page {activePage?.pageNumber ?? 1} of {pages.length}
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!activePage || activePage.pageNumber >= pages.length}
                onClick={() =>
                  setSelectedPage((p) => Math.min(pages.length, p + 1))
                }
              >
                Next
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>

            <div className="flex items-center gap-2">
              <select
                aria-label="Jump to page"
                value={activePage?.pageNumber ?? 1}
                onChange={(e) => setSelectedPage(Number(e.target.value))}
                className="h-8 rounded-lg border border-border-editorial bg-surface px-2 font-mono text-xs text-ink"
              >
                {pages.map((p) => (
                  <option key={p.id} value={p.pageNumber}>
                    Page {p.pageNumber} ({p.extractionMethod})
                  </option>
                ))}
              </select>

              <div className="inline-flex rounded-lg border border-border-editorial bg-subtle p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setTextMode("normalized")}
                  className={`rounded-md px-2.5 py-1 ${
                    textMode === "normalized"
                      ? "bg-surface font-medium text-ink shadow-xs"
                      : "text-ink-muted"
                  }`}
                >
                  Normalized
                </button>
                <button
                  type="button"
                  onClick={() => setTextMode("raw")}
                  className={`rounded-md px-2.5 py-1 ${
                    textMode === "raw"
                      ? "bg-surface font-medium text-ink shadow-xs"
                      : "text-ink-muted"
                  }`}
                >
                  Raw
                </button>
              </div>
            </div>
          </div>

          {activePage ? (
            <div className="grid gap-6 lg:grid-cols-2">
              <Card className="overflow-hidden">
                <CardHeader className="border-b border-border-editorial py-3">
                  <CardTitle className="text-base">
                    Rendered Page Preview (Page {activePage.pageNumber})
                  </CardTitle>
                </CardHeader>
                <CardContent className="bg-subtle/30 p-4">
                  {activePage.previewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={activePage.previewUrl}
                      alt={`Page ${activePage.pageNumber} preview`}
                      className="mx-auto max-h-[720px] w-auto rounded border border-border-editorial bg-white shadow-xs"
                    />
                  ) : (
                    <div className="py-16 text-center text-sm text-ink-muted">
                      Preview image not rendered for this page.
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="border-b border-border-editorial py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-base">
                      Extracted Text &amp; References
                    </CardTitle>
                    <div className="flex items-center gap-2">
                      <Badge
                        tone={
                          activePage.extractionMethod === "unreadable"
                            ? "danger"
                            : activePage.extractionMethod === "ocr"
                            ? "warning"
                            : "success"
                        }
                      >
                        {activePage.extractionMethod}
                      </Badge>
                      <span className="font-mono text-xs text-ink-muted">
                        {activePage.charCount} chars
                      </span>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4 p-5">
                  {activePage.warnings.length > 0 ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-warning">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Extraction notices
                      </div>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4">
                        {activePage.warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  <pre className="max-h-[580px] overflow-auto whitespace-pre-wrap rounded-lg border border-border-editorial bg-canvas p-4 font-sans text-sm leading-relaxed text-ink">
                    {(textMode === "normalized"
                      ? activePage.normalizedText
                      : activePage.rawText) ||
                      "[No readable text extracted on this page.]"}
                  </pre>

                  {activePage.tables.length > 0 ? (
                    <div>
                      <p className="font-mono text-xs uppercase tracking-wider text-ink-muted">
                        Extracted Tables ({activePage.tables.length})
                      </p>
                      <pre className="mt-2 max-h-48 overflow-auto rounded-lg border border-border-editorial bg-subtle/40 p-3 font-mono text-xs text-ink">
                        {JSON.stringify(activePage.tables, null, 2)}
                      </pre>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
