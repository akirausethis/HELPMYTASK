"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";

interface MediaJobLite {
  id: string;
  jobType: string;
  status: string;
  currentStep: string | null;
  errorDetail: { message?: string } | null;
}

/**
 * Shows the real failure reason (from the latest background job) for any
 * generated study artifact, instead of an empty or silently stuck screen.
 */
export function GenerationFailureNotice({
  workspaceId,
  generatedContentId,
  status,
  title = "Generation failed",
  hint,
}: {
  workspaceId: string;
  generatedContentId: string | null | undefined;
  status: string;
  title?: string;
  hint?: string;
}) {
  const enabled = status === "failed" && Boolean(generatedContentId);

  const { data } = useQuery<{ mediaJobs: MediaJobLite[] }>({
    queryKey: ["content-jobs", generatedContentId],
    enabled,
    queryFn: async () => {
      const params = new URLSearchParams({
        workspaceId,
        generatedContentId: generatedContentId ?? "",
        limit: "5",
      });
      const res = await fetch(`/api/jobs?${params.toString()}`);
      if (!res.ok) throw new Error("Failed loading job details");
      return res.json();
    },
  });

  if (status !== "failed") return null;

  const failedJob = data?.mediaJobs.find((j) => j.status === "failed");
  const reason =
    failedJob?.errorDetail?.message ||
    "The background job failed before producing results.";

  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3.5 text-sm text-danger"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        <p className="mt-1 break-words">{reason}</p>
        <p className="mt-1.5 text-xs text-ink-muted">
          {hint ||
            "Your source PDF and settings are kept. Go back and generate again once the issue above is resolved."}
        </p>
      </div>
    </div>
  );
}
