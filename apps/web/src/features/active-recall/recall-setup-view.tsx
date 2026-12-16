"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Mic, Play } from "lucide-react";
import { formatRelativeDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

interface ReadyDoc {
  id: string;
  title: string;
  pageCount: number | null;
}

interface StudySessionSummary {
  id: string;
  title: string;
  language: string;
  readingDurationSec: number;
  recallDurationSec: number;
  status: string;
  createdAt: string;
}

export function RecallSetupView({
  workspaceId,
  workspaceTitle,
  defaultLanguage,
}: {
  workspaceId: string;
  workspaceTitle: string;
  defaultLanguage: "en" | "id";
}) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [language, setLanguage] = useState<"en" | "id">(defaultLanguage);
  const [readingMinutes, setReadingMinutes] = useState(10);
  const [recallMinutes, setRecallMinutes] = useState(5);
  const [hideMaterialDuringRecall, setHideMaterialDuringRecall] =
    useState(true);
  const [selectedDocs, setSelectedDocs] = useState<
    Record<string, { pageStart?: number; pageEnd?: number }>
  >({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const { data: docsData } = useQuery<{ items: ReadyDoc[] }>({
    queryKey: ["documents-ready", workspaceId],
    queryFn: async () => {
      const res = await fetch(
        `/api/documents?workspaceId=${workspaceId}&status=ready&pageSize=50`
      );
      if (!res.ok) throw new Error("Failed loading ready documents");
      return res.json();
    },
  });

  const { data: sessionsData } = useQuery<{ items: StudySessionSummary[] }>({
    queryKey: ["active-recall-sessions", workspaceId],
    queryFn: async () => {
      const res = await fetch(`/api/active-recall?workspaceId=${workspaceId}`);
      if (!res.ok) throw new Error("Failed loading recall sessions");
      return res.json();
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const entries = Object.entries(selectedDocs);
      if (entries.length === 0) {
        throw new Error("Select at least one ready document.");
      }

      const res = await fetch("/api/active-recall", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          title: title.trim() || `Active Recall — ${workspaceTitle}`,
          language,
          selectedDocuments: entries.map(([documentId, scope]) => ({
            documentId,
            ...(scope.pageStart ? { pageStart: scope.pageStart } : {}),
            ...(scope.pageEnd ? { pageEnd: scope.pageEnd } : {}),
          })),
          readingDurationSec: Math.max(30, Math.round(readingMinutes * 60)),
          recallDurationSec: Math.max(30, Math.round(recallMinutes * 60)),
          hideMaterialDuringRecall,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || "Failed creating study session");
      }
      return body.studySession.id as string;
    },
    onSuccess: (sessionId) => {
      router.push(`/workspaces/${workspaceId}/active-recall/${sessionId}`);
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const readyDocs = docsData?.items ?? [];
  const pastSessions = sessionsData?.items ?? [];

  const toggleDoc = (docId: string) => {
    setSelectedDocs((prev) => {
      const next = { ...prev };
      if (next[docId]) {
        delete next[docId];
      } else {
        next[docId] = {};
      }
      return next;
    });
  };

  return (
    <div className="space-y-8">
      <div>
        <Link
          href={`/workspaces/${workspaceId}`}
          className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to {workspaceTitle}
        </Link>
        <h1 className="mt-3 font-serif text-3xl font-semibold text-ink">
          Active Recall Studio
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          Read selected pages under a countdown, close the text, explain
          concepts verbally, and receive evidence-based evaluation against your
          source PDFs.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-xl">Start New Study Session</CardTitle>
            <CardDescription>
              Choose source documents, optional page bounds, and reading/recall
              durations.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {errorMsg ? (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-danger"
              >
                {errorMsg}
              </div>
            ) : null}

            <div>
              <Label htmlFor="ar-title">Session title</Label>
              <Input
                id="ar-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Bab 3 Teori Konstitusi — Recall Drill"
                className="mt-1.5"
              />
            </div>

            <div className="space-y-2">
              <Label>Select source documents &amp; page ranges</Label>
              {readyDocs.length === 0 ? (
                <p className="text-sm text-ink-muted">
                  No ready PDFs available.{" "}
                  <Link
                    href={`/workspaces/${workspaceId}/upload`}
                    className="text-accent underline"
                  >
                    Upload PDFs first
                  </Link>
                  .
                </p>
              ) : (
                <div className="space-y-2">
                  {readyDocs.map((doc) => {
                    const scope = selectedDocs[doc.id];
                    const checked = Boolean(scope);
                    return (
                      <div
                        key={doc.id}
                        className={`rounded-lg border p-3 ${
                          checked
                            ? "border-accent bg-accent-soft/25"
                            : "border-border-editorial"
                        }`}
                      >
                        <label className="flex cursor-pointer items-center justify-between gap-2">
                          <span className="flex items-center gap-2.5 text-sm font-medium text-ink">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleDoc(doc.id)}
                              className="h-4 w-4 accent-accent"
                            />
                            {doc.title}
                          </span>
                          <span className="font-mono text-xs text-ink-muted">
                            {doc.pageCount ?? "?"} pages
                          </span>
                        </label>

                        {checked ? (
                          <div className="mt-3 flex flex-wrap items-center gap-3 pl-6 text-xs">
                            <label className="flex items-center gap-1.5 text-ink-muted">
                              From p.
                              <input
                                type="number"
                                min={1}
                                max={doc.pageCount ?? 999}
                                placeholder="1"
                                value={scope?.pageStart ?? ""}
                                onChange={(e) => {
                                  const val = e.target.value
                                    ? Number(e.target.value)
                                    : undefined;
                                  setSelectedDocs((prev) => ({
                                    ...prev,
                                    [doc.id]: { ...prev[doc.id], pageStart: val },
                                  }));
                                }}
                                className="h-7 w-16 rounded border border-border-editorial bg-surface px-2 font-mono text-ink"
                              />
                            </label>
                            <label className="flex items-center gap-1.5 text-ink-muted">
                              To p.
                              <input
                                type="number"
                                min={1}
                                max={doc.pageCount ?? 999}
                                placeholder={String(doc.pageCount ?? "")}
                                value={scope?.pageEnd ?? ""}
                                onChange={(e) => {
                                  const val = e.target.value
                                    ? Number(e.target.value)
                                    : undefined;
                                  setSelectedDocs((prev) => ({
                                    ...prev,
                                    [doc.id]: { ...prev[doc.id], pageEnd: val },
                                  }));
                                }}
                                className="h-7 w-16 rounded border border-border-editorial bg-surface px-2 font-mono text-ink"
                              />
                            </label>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label htmlFor="ar-read-min">Reading time (minutes)</Label>
                <Input
                  id="ar-read-min"
                  type="number"
                  min={1}
                  max={120}
                  value={readingMinutes}
                  onChange={(e) =>
                    setReadingMinutes(Math.max(1, Number(e.target.value) || 1))
                  }
                  className="mt-1.5"
                />
              </div>

              <div>
                <Label htmlFor="ar-recall-min">Recall duration (minutes)</Label>
                <Input
                  id="ar-recall-min"
                  type="number"
                  min={1}
                  max={60}
                  value={recallMinutes}
                  onChange={(e) =>
                    setRecallMinutes(Math.max(1, Number(e.target.value) || 1))
                  }
                  className="mt-1.5"
                />
              </div>

              <div>
                <Label htmlFor="ar-lang">Spoken &amp; report language</Label>
                <select
                  id="ar-lang"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as "en" | "id")}
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="en">English (EN)</option>
                  <option value="id">Bahasa Indonesia (ID)</option>
                </select>
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 text-sm text-ink">
              <input
                type="checkbox"
                checked={hideMaterialDuringRecall}
                onChange={(e) => setHideMaterialDuringRecall(e.target.checked)}
                className="h-4 w-4 accent-accent"
              />
              Hide and lock reading material automatically when recall begins
            </label>

            <div className="flex justify-end border-t border-border-editorial pt-4">
              <Button
                type="button"
                disabled={
                  Object.keys(selectedDocs).length === 0 ||
                  createMutation.isPending
                }
                onClick={() => {
                  setErrorMsg(null);
                  createMutation.mutate();
                }}
              >
                {createMutation.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Preparing session...
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4" />
                    Open Split-Screen Session
                  </>
                )}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-xl">Recent Sessions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {pastSessions.length === 0 ? (
              <p className="text-sm text-ink-muted">
                No active recall sessions started in this workspace yet.
              </p>
            ) : (
              pastSessions.map((s) => (
                <Link
                  key={s.id}
                  href={
                    s.status === "completed"
                      ? `/workspaces/${workspaceId}/active-recall/${s.id}/report`
                      : `/workspaces/${workspaceId}/active-recall/${s.id}`
                  }
                  className="block rounded-lg border border-border-editorial p-3 hover:border-accent"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-ink">
                      {s.title}
                    </span>
                    <Badge
                      tone={s.status === "completed" ? "success" : "accent"}
                    >
                      {s.status}
                    </Badge>
                  </div>
                  <p className="mt-1 font-mono text-xs text-ink-muted">
                    <Mic className="mr-1 inline h-3 w-3" />
                    {Math.round(s.readingDurationSec / 60)}m read ·{" "}
                    {Math.round(s.recallDurationSec / 60)}m recall ·{" "}
                    {formatRelativeDate(s.createdAt)}
                  </p>
                </Link>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
