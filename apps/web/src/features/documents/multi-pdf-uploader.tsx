"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  FileText,
  Loader2,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { MAX_PDF_FILE_SIZE_BYTES } from "@helpmytask/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

interface UploadQueueItem {
  localId: string;
  file: File;
  status: "queued" | "uploading" | "completed" | "failed";
  progressPct: number;
  documentId?: string;
  errorMessage?: string;
}

function uploadBlobWithProgress(
  url: string,
  body: Blob,
  contentType: string | null,
  onProgress: (loadedBytes: number) => void
): Promise<{ etag: string | null }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    if (contentType) {
      xhr.setRequestHeader("Content-Type", contentType);
    }
    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        onProgress(evt.loaded);
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const etag = xhr.getResponseHeader("ETag");
        resolve({ etag });
      } else {
        reject(new Error(`Storage upload failed with HTTP ${xhr.status}`));
      }
    };
    xhr.onerror = () => reject(new Error("Network error uploading file"));
    xhr.send(body);
  });
}

export function MultiPdfUploader({
  workspaceId,
  workspaceTitle,
  replaceDocumentId,
}: {
  workspaceId: string;
  workspaceTitle: string;
  replaceDocumentId?: string;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);
  const [isUploadingAll, setIsUploadingAll] = useState(false);

  const enqueueFiles = (fileList: FileList | null) => {
    if (!fileList) return;
    const additions: UploadQueueItem[] = [];

    for (const file of Array.from(fileList)) {
      const isPdf =
        file.type === "application/pdf" ||
        file.name.toLowerCase().endsWith(".pdf");

      if (!isPdf) {
        additions.push({
          localId: crypto.randomUUID(),
          file,
          status: "failed",
          progressPct: 0,
          errorMessage: "Only PDF files are accepted.",
        });
        continue;
      }

      if (file.size > MAX_PDF_FILE_SIZE_BYTES) {
        additions.push({
          localId: crypto.randomUUID(),
          file,
          status: "failed",
          progressPct: 0,
          errorMessage: "File exceeds 100 MB limit.",
        });
        continue;
      }

      additions.push({
        localId: crypto.randomUUID(),
        file,
        status: "queued",
        progressPct: 0,
      });
    }

    setQueue((prev) =>
      replaceDocumentId ? additions.slice(0, 1) : [...prev, ...additions]
    );
  };

  const updateItem = (
    localId: string,
    patch: Partial<UploadQueueItem>
  ) => {
    setQueue((prev) =>
      prev.map((item) =>
        item.localId === localId ? { ...item, ...patch } : item
      )
    );
  };

  const processSingleUpload = async (item: UploadQueueItem) => {
    updateItem(item.localId, {
      status: "uploading",
      progressPct: 2,
      errorMessage: undefined,
    });

    try {
      const initRes = await fetch("/api/documents/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "init",
          workspaceId,
          filename: item.file.name,
          contentType: "application/pdf",
          fileSizeBytes: item.file.size,
          replaceDocumentId,
        }),
      });
      const initData = await initRes.json().catch(() => null);
      if (!initRes.ok) {
        throw new Error(
          initData?.error?.message || "Failed to initialize upload"
        );
      }

      const documentId = initData.documentId as string;

      if (!initData.useMultipart) {
        await uploadBlobWithProgress(
          initData.presignedUrl as string,
          item.file,
          "application/pdf",
          (loaded) => {
            const pct = Math.min(95, Math.round((loaded / item.file.size) * 95));
            updateItem(item.localId, { progressPct: Math.max(5, pct) });
          }
        );

        const completeRes = await fetch("/api/documents/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "complete",
            documentId,
          }),
        });
        if (!completeRes.ok) {
          const body = await completeRes.json().catch(() => null);
          throw new Error(
            body?.error?.message || "Failed to finalize document upload"
          );
        }
      } else {
        const uploadId = initData.uploadId as string;
        const partSize = initData.partSizeBytes as number;
        const totalParts = Math.ceil(item.file.size / partSize);
        const uploadedParts: Array<{ partNumber: number; etag: string }> = [];

        try {
          for (let partNumber = 1; partNumber <= totalParts; partNumber += 1) {
            const start = (partNumber - 1) * partSize;
            const end = Math.min(item.file.size, start + partSize);
            const slice = item.file.slice(start, end);

            const signRes = await fetch("/api/documents/upload", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "sign-part",
                documentId,
                uploadId,
                partNumber,
              }),
            });
            const signData = await signRes.json().catch(() => null);
            if (!signRes.ok) {
              throw new Error(
                signData?.error?.message || `Failed signing part ${partNumber}`
              );
            }

            const { etag } = await uploadBlobWithProgress(
              signData.presignedUrl as string,
              slice,
              null,
              (loaded) => {
                const overall = start + loaded;
                const pct = Math.min(
                  95,
                  Math.round((overall / item.file.size) * 95)
                );
                updateItem(item.localId, { progressPct: Math.max(5, pct) });
              }
            );

            if (!etag) {
              throw new Error(
                "Missing ETag header from R2 response (check bucket CORS ExposeHeaders)."
              );
            }

            uploadedParts.push({ partNumber, etag });
          }

          const completeRes = await fetch("/api/documents/upload", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "complete",
              documentId,
              uploadId,
              parts: uploadedParts,
            }),
          });
          if (!completeRes.ok) {
            const body = await completeRes.json().catch(() => null);
            throw new Error(
              body?.error?.message || "Failed completing multipart upload"
            );
          }
        } catch (partErr) {
          await fetch("/api/documents/upload", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "abort",
              documentId,
              uploadId,
            }),
          }).catch(() => undefined);
          throw partErr;
        }
      }

      updateItem(item.localId, {
        status: "completed",
        progressPct: 100,
        documentId,
      });
    } catch (err) {
      updateItem(item.localId, {
        status: "failed",
        errorMessage: err instanceof Error ? err.message : "Upload failed",
      });
    }
  };

  const startAllQueued = async () => {
    const queued = queue.filter((q) => q.status === "queued");
    if (queued.length === 0) return;

    setIsUploadingAll(true);
    try {
      for (const item of queued) {
        await processSingleUpload(item);
      }
    } finally {
      setIsUploadingAll(false);
    }
  };

  const pendingCount = queue.filter((q) => q.status === "queued").length;

  return (
    <div className="space-y-8">
      <div>
        <Link
          href={`/workspaces/${workspaceId}`}
          className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to {workspaceTitle}
        </Link>

        <h1 className="mt-3 font-serif text-3xl font-semibold tracking-tight text-ink">
          {replaceDocumentId ? "Replace PDF Document" : "Upload Source PDFs"}
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          Upload native or scanned Indonesian/English PDFs (up to 100 MB each).
          Files transfer directly to private storage and enter background
          extraction automatically.
        </p>
      </div>

      <Card
        className={`border-2 border-dashed transition-colors ${
          isDragging
            ? "border-accent bg-accent-soft/40"
            : "border-border-editorial bg-surface"
        }`}
      >
        <CardContent
          className="flex flex-col items-center justify-center py-14 text-center"
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            enqueueFiles(e.dataTransfer.files);
          }}
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-subtle text-accent">
            <UploadCloud className="h-6 w-6" aria-hidden="true" />
          </div>
          <p className="mt-4 font-serif text-xl font-semibold text-ink">
            Drop PDF files here
          </p>
          <p className="mt-1 text-sm text-ink-muted">
            Supports simultaneous multi-PDF uploads, scanned pages, and mixed
            text/image documents.
          </p>
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
            multiple={!replaceDocumentId}
            className="hidden"
            onChange={(e) => enqueueFiles(e.target.files)}
          />
          <Button
            type="button"
            variant="secondary"
            className="mt-5"
            onClick={() => inputRef.current?.click()}
          >
            Choose PDF files
          </Button>
        </CardContent>
      </Card>

      {queue.length > 0 ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-xl font-semibold text-ink">
              Upload Queue ({queue.length})
            </h2>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isUploadingAll}
                onClick={() => setQueue([])}
              >
                Clear list
              </Button>
              <Button
                type="button"
                disabled={pendingCount === 0 || isUploadingAll}
                onClick={startAllQueued}
              >
                {isUploadingAll ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Uploading...
                  </>
                ) : (
                  `Upload ${pendingCount} ${
                    pendingCount === 1 ? "file" : "files"
                  }`
                )}
              </Button>
            </div>
          </div>

          <div className="space-y-3">
            {queue.map((item) => (
              <Card key={item.localId}>
                <CardContent className="p-4">
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex min-w-0 items-center gap-3">
                      <FileText
                        className="h-5 w-5 shrink-0 text-accent"
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink">
                          {item.file.name}
                        </p>
                        <p className="font-mono text-xs text-ink-muted">
                          {(item.file.size / (1024 * 1024)).toFixed(2)} MB
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      {item.status === "completed" ? (
                        <Badge tone="success">
                          <CheckCircle2 className="mr-1 h-3 w-3" />
                          Queued for extraction
                        </Badge>
                      ) : item.status === "failed" ? (
                        <Badge tone="danger">
                          <AlertCircle className="mr-1 h-3 w-3" />
                          Failed
                        </Badge>
                      ) : item.status === "uploading" ? (
                        <Badge tone="accent">{item.progressPct}%</Badge>
                      ) : (
                        <Badge tone="neutral">Ready</Badge>
                      )}

                      {item.status === "completed" && item.documentId ? (
                        <Link
                          href={`/workspaces/${workspaceId}/documents/${item.documentId}`}
                          className="text-xs font-medium text-accent underline-offset-4 hover:underline"
                        >
                          Open viewer
                        </Link>
                      ) : null}

                      {item.status !== "uploading" ? (
                        <button
                          type="button"
                          aria-label={`Remove ${item.file.name}`}
                          onClick={() =>
                            setQueue((prev) =>
                              prev.filter((q) => q.localId !== item.localId)
                            )
                          }
                          className="rounded p-1 text-ink-muted hover:bg-subtle hover:text-ink"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {item.status === "uploading" || item.status === "completed" ? (
                    <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-subtle">
                      <div
                        className="h-full bg-accent transition-all"
                        style={{ width: `${item.progressPct}%` }}
                      />
                    </div>
                  ) : null}

                  {item.errorMessage ? (
                    <p className="mt-2 text-xs text-danger">
                      {item.errorMessage}
                    </p>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
