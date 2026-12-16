"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Download,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Volume2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";

interface Speaker {
  id: string;
  name: string;
  role: string;
  voiceId: string;
}

interface Segment {
  id: string;
  speakerId: string;
  sectionTitle: string;
  timestampSec: number;
  text: string;
  isIllustrativeExample: boolean;
  sourceRefs: Array<{ documentId: string; pageNumber: number }>;
}

interface PodcastDetailResponse {
  podcast: {
    id: string;
    workspaceId: string;
    title: string;
    language: "en" | "id";
    status: string;
    format: string;
    speakers: Speaker[];
    segments: Segment[];
    totalEstimatedSec: number;
    version: number;
  };
  audioAssets: Array<{
    id: string;
    scriptVersion: number;
    durationSec: number;
    mimeType: string;
    audioSignedUrl: string | null;
    isCurrent: boolean;
    createdAt: string;
  }>;
  latestJob: {
    id: string;
    jobType: string;
    status: string;
    progressPct: number;
    currentStep: string | null;
    errorMessage?: string | null;
  } | null;
}

const VOICES = ["Kore", "Puck", "Zephyr", "Fenrir", "Aoede", "Charon"];

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function PodcastWorkspaceView({
  workspaceId,
  podcastId,
}: {
  workspaceId: string;
  podcastId: string;
}) {
  const queryClient = useQueryClient();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [draftSpeakers, setDraftSpeakers] = useState<Speaker[] | null>(null);
  const [draftSegments, setDraftSegments] = useState<Segment[] | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const { data, isLoading, isError, error } = useQuery<PodcastDetailResponse>({
    queryKey: ["podcast", podcastId],
    queryFn: async () => {
      const res = await fetch(`/api/podcasts?podcastId=${podcastId}`);
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Failed loading podcast");
      }
      return res.json();
    },
    refetchInterval: (query) => {
      const st = query.state.data?.podcast.status;
      const jobSt = query.state.data?.latestJob?.status;
      return st === "generating" ||
        jobSt === "queued" ||
        jobSt === "running"
        ? 2500
        : false;
    },
  });

  const speakers = useMemo(
    () => draftSpeakers ?? data?.podcast.speakers ?? [],
    [draftSpeakers, data?.podcast.speakers]
  );

  const segments = useMemo(
    () => draftSegments ?? data?.podcast.segments ?? [],
    [draftSegments, data?.podcast.segments]
  );

  const saveScriptMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/podcasts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save-script",
          podcastId,
          speakers,
          segments,
        }),
      });
      if (!res.ok) throw new Error("Failed saving script");
      return res.json();
    },
    onSuccess: () => {
      setDraftSpeakers(null);
      setDraftSegments(null);
      setStatusMessage("Script saved. You can now regenerate audio.");
      queryClient.invalidateQueries({ queryKey: ["podcast", podcastId] });
    },
  });

  const retryScriptMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/podcasts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "retry-script",
          podcastId,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Failed retrying podcast script");
      }
      return res.json();
    },
    onSuccess: () => {
      setStatusMessage("Retrying podcast script generation...");
      queryClient.invalidateQueries({ queryKey: ["podcast", podcastId] });
    },
  });

  const generateAudioMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/podcasts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate-audio",
          podcastId,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Failed queueing audio");
      }
      return res.json();
    },
    onSuccess: () => {
      setStatusMessage("Audio synthesis started via Gemini TTS.");
      queryClient.invalidateQueries({ queryKey: ["podcast", podcastId] });
    },
  });

  if (isLoading) {
    return <Card className="h-96 animate-pulse bg-subtle/40" />;
  }

  if (isError || !data) {
    return (
      <Card className="border-red-200 bg-red-50">
        <CardContent className="p-6 text-sm text-danger">
          {(error as Error)?.message || "Unable to load podcast."}
        </CardContent>
      </Card>
    );
  }

  const { podcast, audioAssets, latestJob } = data;
  const currentAudio = audioAssets.find((a) => a.isCurrent) ?? audioAssets[0];
  const isAudioRunning =
    latestJob?.jobType === "podcast-audio-generation" &&
    (latestJob.status === "queued" || latestJob.status === "running");

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-border-editorial pb-5 sm:flex-row sm:items-start">
        <div>
          <Link
            href={`/workspaces/${workspaceId}/podcasts`}
            className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"
          >
            <ArrowLeft className="h-4 w-4" />
            All podcasts
          </Link>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Badge
              tone={
                podcast.status === "ready"
                  ? "success"
                  : podcast.status === "failed"
                  ? "danger"
                  : "accent"
              }
            >
              {podcast.status}
            </Badge>
            <Badge tone="neutral">{podcast.format}</Badge>
            <Badge tone="neutral">Script v{podcast.version}</Badge>
          </div>
          <h1 className="mt-2 font-serif text-3xl font-semibold text-ink">
            {podcast.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={
              (!draftSpeakers && !draftSegments) ||
              saveScriptMutation.isPending
            }
            onClick={() => saveScriptMutation.mutate()}
          >
            <Save className="h-4 w-4" />
            Save script
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={
              segments.length === 0 ||
              isAudioRunning ||
              generateAudioMutation.isPending
            }
            onClick={() => generateAudioMutation.mutate()}
          >
            {isAudioRunning ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Rendering audio ({latestJob?.progressPct ?? 0}%)...
              </>
            ) : (
              <>
                <Volume2 className="h-4 w-4" />
                {currentAudio ? "Regenerate Audio" : "Generate Audio"}
              </>
            )}
          </Button>
        </div>
      </div>

      {podcast.status === "failed" || latestJob?.status === "failed" ? (
        <div
          role="alert"
          className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3.5 text-sm text-danger"
        >
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Podcast generation failed</p>
            <p className="mt-1 break-words">
              {latestJob?.errorMessage ||
                "Unable to generate podcast from the selected source PDFs. Click Retry Generation to try again."}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            className="shrink-0 whitespace-nowrap"
            disabled={retryScriptMutation.isPending}
            onClick={() => retryScriptMutation.mutate()}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            {retryScriptMutation.isPending ? "Retrying..." : "Retry Generation"}
          </Button>
        </div>
      ) : null}

      {statusMessage ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-success">
          {statusMessage}
        </div>
      ) : null}

      {/* Audio Player */}
      {currentAudio?.audioSignedUrl ? (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-lg">
                Synthesized Episode Audio (Script v{currentAudio.scriptVersion})
              </CardTitle>
              <a
                href={currentAudio.audioSignedUrl}
                download
                className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
              >
                <Download className="h-3.5 w-3.5" />
                Download Audio
              </a>
            </div>
          </CardHeader>
          <CardContent>
            <audio
              ref={audioRef}
              controls
              src={currentAudio.audioSignedUrl}
              className="w-full"
            />
          </CardContent>
        </Card>
      ) : null}

      {podcast.status === "generating" ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-2 py-16 text-center text-sm text-ink-muted">
            <div className="flex items-center gap-3">
              <Loader2 className="h-5 w-5 animate-spin text-accent" />
              <span className="font-medium text-ink">
                {latestJob?.currentStep === "running_ocr_on_source_pdf"
                  ? "Extracting scanned PDF text via batched OCR first..."
                  : "Writing structured podcast dialogue from your Shared Knowledge..."}
              </span>
            </div>
            {typeof latestJob?.progressPct === "number" ? (
              <span className="font-mono text-xs text-ink-muted">
                Progress: {latestJob.progressPct}%
              </span>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          {/* Speaker Voices */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Voice Cast</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-3">
              {speakers.map((sp, idx) => (
                <div
                  key={sp.id}
                  className="space-y-2 rounded-lg border border-border-editorial bg-canvas p-3"
                >
                  <Input
                    value={sp.name}
                    onChange={(e) => {
                      const next = speakers.map((s, i) =>
                        i === idx ? { ...s, name: e.target.value } : s
                      );
                      setDraftSpeakers(next);
                    }}
                    aria-label="Speaker name"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-ink-muted">{sp.role}</span>
                    <select
                      aria-label={`Voice for ${sp.name}`}
                      value={sp.voiceId}
                      onChange={(e) => {
                        const next = speakers.map((s, i) =>
                          i === idx ? { ...s, voiceId: e.target.value } : s
                        );
                        setDraftSpeakers(next);
                      }}
                      className="h-8 rounded border border-border-editorial bg-surface px-2 font-mono text-xs"
                    >
                      {VOICES.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Editable Dialogue Turns */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-serif text-2xl font-semibold text-ink">
                Dialogue Script ({segments.length} turns)
              </h2>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  const last = segments[segments.length - 1];
                  setDraftSegments([
                    ...segments,
                    {
                      id: crypto.randomUUID(),
                      speakerId: speakers[0]?.id ?? "speaker-1",
                      sectionTitle: last?.sectionTitle ?? "Discussion",
                      timestampSec: (last?.timestampSec ?? 0) + 20,
                      text: "",
                      isIllustrativeExample: false,
                      sourceRefs: [],
                    },
                  ]);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                Add turn
              </Button>
            </div>

            {segments.map((seg, idx) => (
              <Card key={seg.id}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (audioRef.current) {
                            audioRef.current.currentTime = seg.timestampSec;
                            void audioRef.current.play();
                          }
                        }}
                        className="rounded bg-subtle px-2 py-0.5 font-mono text-xs text-ink hover:text-accent"
                      >
                        {formatSec(seg.timestampSec)}
                      </button>
                      <select
                        value={seg.speakerId}
                        onChange={(e) => {
                          const next = segments.map((s, i) =>
                            i === idx ? { ...s, speakerId: e.target.value } : s
                          );
                          setDraftSegments(next);
                        }}
                        className="h-7 rounded border border-border-editorial bg-surface px-2 text-xs font-medium"
                      >
                        {speakers.map((sp) => (
                          <option key={sp.id} value={sp.id}>
                            {sp.name}
                          </option>
                        ))}
                      </select>
                      <span className="font-mono text-xs text-ink-muted">
                        {seg.sectionTitle}
                      </span>
                      {seg.isIllustrativeExample ? (
                        <Badge tone="warning">Illustrative example</Badge>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {seg.sourceRefs.map((ref, rIdx) => (
                        <Link
                          key={rIdx}
                          href={`/workspaces/${workspaceId}/documents/${ref.documentId}?page=${ref.pageNumber}`}
                          className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[11px] text-accent hover:underline"
                        >
                          p.{ref.pageNumber}
                        </Link>
                      ))}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Remove turn"
                        onClick={() =>
                          setDraftSegments(
                            segments.filter((_, i) => i !== idx)
                          )
                        }
                      >
                        <Trash2 className="h-4 w-4 text-danger" />
                      </Button>
                    </div>
                  </div>

                  <Textarea
                    value={seg.text}
                    onChange={(e) => {
                      const next = segments.map((s, i) =>
                        i === idx ? { ...s, text: e.target.value } : s
                      );
                      setDraftSegments(next);
                    }}
                    className="min-h-20"
                  />
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
