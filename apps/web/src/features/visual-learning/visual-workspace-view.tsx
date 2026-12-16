"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Download,
  Film,
  Loader2,
  RefreshCw,
  Save,
  Video,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";

interface SceneItem {
  id: string;
  sceneIndex: number;
  title: string;
  durationSec: number;
  visualPrompt: string;
  narrationText: string;
  onScreenText: string;
  sourceCitationsJson: Array<{ documentId: string; pageNumber: number }>;
  status: string;
  errorMessage: string | null;
  slideUrl: string | null;
  audioUrl: string | null;
  clipUrl: string | null;
}

interface VisualDetailResponse {
  storyboard: {
    id: string;
    workspaceId: string;
    title: string;
    language: string;
    status: string;
    visualStyle: string;
    aspectRatio: string;
    renderMode: "ai_video" | "narrated_slides_fallback";
    subtitleEnabled: boolean;
    outline: {
      coreObjective?: string;
      logicalProgression?: string[];
    };
  };
  scenes: SceneItem[];
  videoAssets: Array<{
    id: string;
    renderType: "ai_video" | "narrated_slides_fallback";
    durationSec: number;
    resolution: string;
    videoUrl: string | null;
    srtUrl: string | null;
    isCurrent: boolean;
  }>;
  costEstimate: {
    totalDurationSec: number;
    estimatedVideoCostUsd: number;
    estimatedTtsCostUsd: number;
    estimatedTotalUsd: number;
  };
  latestJob: {
    id: string;
    jobType: string;
    status: string;
    progressPct: number;
    currentStep: string | null;
    errorMessage?: string | null;
  } | null;
}

export function VisualWorkspaceView({
  workspaceId,
  storyboardId,
}: {
  workspaceId: string;
  storyboardId: string;
}) {
  const queryClient = useQueryClient();
  const [draftScenes, setDraftScenes] = useState<SceneItem[] | null>(null);
  const [selectedRenderMode, setSelectedRenderMode] = useState<
    "ai_video" | "narrated_slides_fallback" | null
  >(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const { data, isLoading, isError, error } = useQuery<VisualDetailResponse>({
    queryKey: ["visual-storyboard", storyboardId],
    queryFn: async () => {
      const res = await fetch(
        `/api/visual-learning?storyboardId=${storyboardId}`
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Failed loading storyboard");
      }
      return res.json();
    },
    refetchInterval: (query) => {
      const st = query.state.data?.storyboard.status;
      const jobSt = query.state.data?.latestJob?.status;
      return st === "generating" ||
        jobSt === "queued" ||
        jobSt === "running"
        ? 2500
        : false;
    },
  });

  const scenes = useMemo(
    () => draftScenes ?? data?.scenes ?? [],
    [draftScenes, data?.scenes]
  );

  const effectiveMode =
    selectedRenderMode ?? data?.storyboard.renderMode ?? "ai_video";

  const saveScenesMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/visual-learning", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save-scenes",
          storyboardId,
          renderMode: effectiveMode,
          scenes: scenes.map((s) => ({
            id: s.id,
            title: s.title,
            durationSec: Number(s.durationSec) || 6,
            visualPrompt: s.visualPrompt,
            narrationText: s.narrationText,
            onScreenText: s.onScreenText,
          })),
        }),
      });
      if (!res.ok) throw new Error("Failed saving storyboard scenes");
      return res.json();
    },
    onSuccess: () => {
      setDraftScenes(null);
      setStatusMessage("Storyboard changes saved.");
      queryClient.invalidateQueries({
        queryKey: ["visual-storyboard", storyboardId],
      });
    },
  });

  const retryStoryboardMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/visual-learning", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retry-storyboard", storyboardId }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Retry failed to start");
      }
      return res.json();
    },
    onSuccess: () => {
      setStatusMessage("Retrying storyboard generation...");
      queryClient.invalidateQueries({
        queryKey: ["visual-storyboard", storyboardId],
      });
    },
  });

  const renderMutation = useMutation({
    mutationFn: async (mode: "ai_video" | "narrated_slides_fallback") => {
      const res = await fetch("/api/visual-learning", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "render",
          storyboardId,
          renderMode: mode,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Render failed to queue");
      }
      return res.json();
    },
    onSuccess: () => {
      setStatusMessage(
        "Rendering queued. Concurrency is capped to protect video quotas."
      );
      queryClient.invalidateQueries({
        queryKey: ["visual-storyboard", storyboardId],
      });
    },
  });

  if (isLoading) {
    return <Card className="h-96 animate-pulse bg-subtle/40" />;
  }

  if (isError || !data) {
    return (
      <Card className="border-red-200 bg-red-50">
        <CardContent className="p-6 text-sm text-danger">
          {(error as Error)?.message || "Unable to load storyboard."}
        </CardContent>
      </Card>
    );
  }

  const { storyboard, videoAssets, costEstimate, latestJob } = data;
  const currentAsset =
    videoAssets.find((a) => a.isCurrent) ?? videoAssets[0] ?? null;
  const isRendering =
    latestJob?.jobType === "visual-video-rendering" &&
    (latestJob.status === "queued" || latestJob.status === "running");

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-border-editorial pb-5 sm:flex-row sm:items-start">
        <div>
          <Link
            href={`/workspaces/${workspaceId}/visual-learning`}
            className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"
          >
            <ArrowLeft className="h-4 w-4" />
            All visual lessons
          </Link>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Badge
              tone={storyboard.status === "ready" ? "success" : "accent"}
            >
              {storyboard.status}
            </Badge>
            <Badge tone="neutral">{storyboard.aspectRatio}</Badge>
            <Badge
              tone={
                storyboard.renderMode === "narrated_slides_fallback"
                  ? "warning"
                  : "accent"
              }
            >
              {storyboard.renderMode === "narrated_slides_fallback"
                ? "Narrated Slide Lesson (Alternative)"
                : "AI Video"}
            </Badge>
          </div>
          <h1 className="mt-2 font-serif text-3xl font-semibold text-ink">
            {storyboard.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!draftScenes || saveScenesMutation.isPending}
            onClick={() => saveScenesMutation.mutate()}
          >
            <Save className="h-4 w-4" />
            Save storyboard
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={scenes.length === 0 || isRendering}
            onClick={() => renderMutation.mutate("narrated_slides_fallback")}
          >
            <Film className="h-4 w-4" />
            Render Narrated Slides
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={scenes.length === 0 || isRendering}
            onClick={() => renderMutation.mutate("ai_video")}
          >
            {isRendering ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Rendering ({latestJob?.progressPct ?? 0}%)...
              </>
            ) : (
              <>
                <Video className="h-4 w-4" />
                Render AI Video
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Cost & Mode Telemetry */}
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 text-xs">
          <div className="flex flex-wrap items-center gap-6 font-mono">
            <div>
              <span className="text-ink-muted">Scenes:</span>{" "}
              <strong className="text-ink">{scenes.length}</strong>
            </div>
            <div>
              <span className="text-ink-muted">Duration:</span>{" "}
              <strong className="text-ink">
                {Math.round(costEstimate.totalDurationSec)}s
              </strong>
            </div>
            <div>
              <span className="text-ink-muted">Est. AI Video + TTS:</span>{" "}
              <strong className="text-accent">
                ~${costEstimate.estimatedTotalUsd.toFixed(2)}
              </strong>
            </div>
          </div>

          <select
            aria-label="Default render mode"
            value={effectiveMode}
            onChange={(e) =>
              setSelectedRenderMode(
                e.target.value as "ai_video" | "narrated_slides_fallback"
              )
            }
            className="h-8 rounded-lg border border-border-editorial bg-surface px-2.5 text-xs"
          >
            <option value="ai_video">AI Video (with slide fallback)</option>
            <option value="narrated_slides_fallback">
              Narrated Slide Alternative ($0 video)
            </option>
          </select>
        </CardContent>
      </Card>

      {statusMessage ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-success">
          {statusMessage}
        </div>
      ) : null}

      {storyboard.status === "failed" || latestJob?.status === "failed" ? (
        <div
          role="alert"
          className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3.5 text-sm text-danger"
        >
          <div className="min-w-0 flex-1">
            <p className="font-semibold">
              {latestJob?.jobType === "visual-video-rendering"
                ? "Rendering failed"
                : "Storyboard generation failed"}
            </p>
            <p className="mt-1 break-words">
              {latestJob?.errorMessage ||
                "Unable to generate this visual lesson. Click Retry to try again."}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            className="shrink-0 whitespace-nowrap"
            disabled={retryStoryboardMutation.isPending}
            onClick={() =>
              latestJob?.jobType === "visual-video-rendering" && scenes.length > 0
                ? renderMutation.mutate(effectiveMode)
                : retryStoryboardMutation.mutate()
            }
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            {retryStoryboardMutation.isPending ? "Retrying..." : "Retry"}
          </Button>
        </div>
      ) : null}

      {/* Completed Video Player */}
      {currentAsset?.videoUrl ? (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CardTitle className="text-lg">Rendered Lesson Video</CardTitle>
                <Badge
                  tone={
                    currentAsset.renderType === "narrated_slides_fallback"
                      ? "warning"
                      : "success"
                  }
                >
                  {currentAsset.renderType === "narrated_slides_fallback"
                    ? "Narrated Slide Lesson (Alternative)"
                    : "AI Video"}
                </Badge>
              </div>
              <div className="flex items-center gap-3 text-xs">
                {currentAsset.srtUrl ? (
                  <a
                    href={currentAsset.srtUrl}
                    download="subtitles.srt"
                    className="font-medium text-accent hover:underline"
                  >
                    Download .srt
                  </a>
                ) : null}
                <a
                  href={currentAsset.videoUrl}
                  download="lesson.mp4"
                  className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export MP4
                </a>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <video
              controls
              src={currentAsset.videoUrl}
              className="mx-auto max-h-[480px] w-full rounded-lg bg-black"
            />
          </CardContent>
        </Card>
      ) : null}

      {storyboard.status === "generating" ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-2 py-16 text-center text-sm text-ink-muted">
            <div className="flex items-center gap-3">
              <Loader2 className="h-5 w-5 animate-spin text-accent" />
              <span className="font-medium text-ink">
                {latestJob?.currentStep === "running_ocr_on_source_pdf"
                  ? "Extracting scanned PDF text via OCR first..."
                  : "Building learning outline and scene-by-scene storyboard..."}
              </span>
            </div>
            {typeof latestJob?.progressPct === "number" ? (
              <span className="font-mono text-xs">
                Progress: {latestJob.progressPct}%
              </span>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {scenes.map((scene, idx) => (
            <Card key={scene.id}>
              <CardHeader className="border-b border-border-editorial py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge tone="neutral">Scene {idx + 1}</Badge>
                    <Input
                      value={scene.title}
                      onChange={(e) => {
                        const next = scenes.map((s, i) =>
                          i === idx ? { ...s, title: e.target.value } : s
                        );
                        setDraftScenes(next);
                      }}
                      className="h-8 w-64 font-medium"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-ink-muted">
                      {Math.round(scene.durationSec)}s
                    </span>
                    <Badge
                      tone={scene.status === "ready" ? "success" : "neutral"}
                    >
                      {scene.status}
                    </Badge>
                    {scene.sourceCitationsJson.map((ref, rIdx) => (
                      <Link
                        key={rIdx}
                        href={`/workspaces/${workspaceId}/documents/${ref.documentId}?page=${ref.pageNumber}`}
                        className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[11px] text-accent hover:underline"
                      >
                        p.{ref.pageNumber}
                      </Link>
                    ))}
                  </div>
                </div>
              </CardHeader>

              <CardContent className="grid gap-4 p-4 lg:grid-cols-3">
                <div className="space-y-2">
                  {scene.slideUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={scene.slideUrl}
                      alt={`Scene ${idx + 1} slide`}
                      className="w-full rounded-lg border border-border-editorial"
                    />
                  ) : (
                    <div className="flex h-36 items-center justify-center rounded-lg border border-dashed border-border-editorial bg-subtle/40 text-xs text-ink-muted">
                      Slide preview renders when you click Render
                    </div>
                  )}
                  {scene.audioUrl ? (
                    <audio controls src={scene.audioUrl} className="w-full" />
                  ) : null}
                  {scene.errorMessage ? (
                    <p className="text-xs text-warning">{scene.errorMessage}</p>
                  ) : null}
                </div>

                <div className="space-y-3 lg:col-span-2">
                  <div>
                    <p className="mb-1 font-mono text-xs text-ink-muted">
                      Visual Direction
                    </p>
                    <Textarea
                      value={scene.visualPrompt}
                      onChange={(e) => {
                        const next = scenes.map((s, i) =>
                          i === idx ? { ...s, visualPrompt: e.target.value } : s
                        );
                        setDraftScenes(next);
                      }}
                      className="min-h-20"
                    />
                  </div>
                  <div>
                    <p className="mb-1 font-mono text-xs text-ink-muted">
                      Narration Script
                    </p>
                    <Textarea
                      value={scene.narrationText}
                      onChange={(e) => {
                        const next = scenes.map((s, i) =>
                          i === idx
                            ? { ...s, narrationText: e.target.value }
                            : s
                        );
                        setDraftScenes(next);
                      }}
                      className="min-h-20"
                    />
                  </div>
                  <div>
                    <p className="mb-1 font-mono text-xs text-ink-muted">
                      On-Screen Text Overlay
                    </p>
                    <Input
                      value={scene.onScreenText}
                      onChange={(e) => {
                        const next = scenes.map((s, i) =>
                          i === idx ? { ...s, onScreenText: e.target.value } : s
                        );
                        setDraftScenes(next);
                      }}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
