"use client";

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, XCircle } from "lucide-react";
import { formatRelativeDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface JobsResponse {
  documentJobs: Array<{
    id: string;
    documentId: string;
    stage: string;
    status: string;
    progressPct: number;
    errorDetail: Record<string, unknown> | null;
    createdAt: string;
  }>;
  mediaJobs: Array<{
    id: string;
    jobType: string;
    status: string;
    progressPct: number;
    currentStep: string | null;
    createdAt: string;
  }>;
}

export function JobHistoryView({
  workspaceId,
  workspaceTitle,
}: {
  workspaceId: string;
  workspaceTitle: string;
}) {
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery<JobsResponse>({
    queryKey: ["jobs", workspaceId],
    queryFn: async () => {
      const res = await fetch(`/api/jobs?workspaceId=${workspaceId}`);
      if (!res.ok) throw new Error("Failed to load job history");
      return res.json();
    },
    refetchInterval: 5000,
  });

  const cancelMutation = useMutation({
    mutationFn: async (jobId: string) => {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "cancel",
          jobId,
          workspaceId,
        }),
      });
      if (!res.ok) throw new Error("Failed cancelling job");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["jobs", workspaceId] });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <Link
          href={`/workspaces/${workspaceId}`}
          className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to {workspaceTitle}
        </Link>
        <h1 className="mt-3 font-serif text-3xl font-semibold text-ink">
          Processing &amp; Generation History
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          Durable Inngest stage ledger for document extraction, OCR, chunking,
          embeddings, and background AI/media generation jobs.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">AI &amp; Media Generation Jobs</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="h-24 animate-pulse rounded bg-subtle/40" />
          ) : !data?.mediaJobs.length ? (
            <p className="text-sm text-ink-muted">
              No AI or media generation jobs recorded in this workspace yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border-editorial font-mono text-xs text-ink-muted">
                  <tr>
                    <th className="py-2 pr-4">Job Type</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Progress</th>
                    <th className="py-2 pr-4">Step</th>
                    <th className="py-2 pr-4">Created</th>
                    <th className="py-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-editorial/60">
                  {data.mediaJobs.map((job) => {
                    const active =
                      job.status === "queued" || job.status === "running";
                    return (
                      <tr key={job.id}>
                        <td className="py-2.5 pr-4 font-mono text-xs text-ink">
                          {job.jobType}
                        </td>
                        <td className="py-2.5 pr-4">
                          <Badge
                            tone={
                              job.status === "succeeded"
                                ? "success"
                                : job.status === "failed"
                                ? "danger"
                                : job.status === "cancelled"
                                ? "warning"
                                : "accent"
                            }
                          >
                            {job.status}
                          </Badge>
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-xs">
                          {job.progressPct}%
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-xs text-ink-muted">
                          {job.currentStep ?? "—"}
                        </td>
                        <td className="py-2.5 pr-4 text-xs text-ink-muted">
                          {formatRelativeDate(job.createdAt)}
                        </td>
                        <td className="py-2.5">
                          {active ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={cancelMutation.isPending}
                              onClick={() => cancelMutation.mutate(job.id)}
                            >
                              <XCircle className="h-3.5 w-3.5 text-danger" />
                              Cancel
                            </Button>
                          ) : (
                            <span className="font-mono text-xs text-ink-muted">
                              —
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Document Processing Stages</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="h-32 animate-pulse rounded bg-subtle/40" />
          ) : !data?.documentJobs.length ? (
            <p className="text-sm text-ink-muted">
              No background document jobs recorded in this workspace yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border-editorial font-mono text-xs text-ink-muted">
                  <tr>
                    <th className="py-2 pr-4">Stage</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Progress</th>
                    <th className="py-2 pr-4">Document</th>
                    <th className="py-2">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-editorial/60">
                  {data.documentJobs.map((job) => (
                    <tr key={job.id}>
                      <td className="py-2.5 pr-4 font-mono text-xs text-ink">
                        {job.stage}
                      </td>
                      <td className="py-2.5 pr-4">
                        <Badge
                          tone={
                            job.status === "succeeded"
                              ? "success"
                              : job.status === "failed"
                              ? "danger"
                              : "accent"
                          }
                        >
                          {job.status}
                        </Badge>
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs">
                        {job.progressPct}%
                      </td>
                      <td className="py-2.5 pr-4">
                        <Link
                          href={`/workspaces/${workspaceId}/documents/${job.documentId}`}
                          className="font-mono text-xs text-accent hover:underline"
                        >
                          {job.documentId.slice(0, 8)}...
                        </Link>
                      </td>
                      <td className="py-2.5 text-xs text-ink-muted">
                        {formatRelativeDate(job.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
