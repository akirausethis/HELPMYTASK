"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Headphones, Loader2, Sparkles } from "lucide-react";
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

interface PodcastSummary {
  id: string;
  title: string;
  language: string;
  status: string;
  format: string;
  speakerCount: number;
  totalEstimatedSec: number;
  createdAt: string;
}

const PODCAST_FORMATS = [
  { id: "solo_tutor", label: "Solo Tutor" },
  { id: "two_host", label: "Two-Host Conversation" },
  { id: "teacher_student", label: "Teacher & Student" },
  { id: "academic_discussion", label: "Academic Discussion" },
  { id: "quick_revision", label: "Quick Revision" },
  { id: "deep_dive", label: "Deep-Dive Lesson" },
] as const;

export function PodcastSetupView({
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
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [language, setLanguage] = useState<"en" | "id">(defaultLanguage);
  const [format, setFormat] = useState<
    (typeof PODCAST_FORMATS)[number]["id"]
  >("two_host");
  const [targetDurationMin, setTargetDurationMin] = useState(6);
  const [speakerCount, setSpeakerCount] = useState(2);
  const [speakingStyle, setSpeakingStyle] = useState("conversational");
  const [explanationDepth, setExplanationDepth] = useState("balanced");
  const [audienceLevel, setAudienceLevel] = useState("university");
  const [speakingSpeed, setSpeakingSpeed] = useState(1.0);
  const [includeIntroOutro, setIncludeIntroOutro] = useState(true);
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

  const { data: podcastsData } = useQuery<{ items: PodcastSummary[] }>({
    queryKey: ["workspace-podcasts", workspaceId],
    queryFn: async () => {
      const res = await fetch(`/api/podcasts?workspaceId=${workspaceId}`);
      if (!res.ok) throw new Error("Failed loading podcasts");
      return res.json();
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      if (selectedDocIds.length === 0) {
        throw new Error("Select at least one ready document.");
      }

      const res = await fetch("/api/podcasts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          title: title.trim() || `Audio Lesson — ${workspaceTitle}`,
          documentIds: selectedDocIds,
          language,
          format,
          targetDurationMin,
          speakerCount: format === "solo_tutor" ? 1 : speakerCount,
          speakingStyle,
          explanationDepth,
          audienceLevel,
          speakingSpeed,
          includeIntroOutro,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || "Failed starting podcast");
      }
      return body.podcastId as string;
    },
    onSuccess: (podcastId) => {
      router.push(`/workspaces/${workspaceId}/podcasts/${podcastId}`);
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const readyDocs = docsData?.items ?? [];
  const pastPodcasts = podcastsData?.items ?? [];

  const toggleDoc = (id: string) => {
    setSelectedDocIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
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
          AI Podcast Studio
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          Generate source-grounded narrated scripts first, edit dialogue turns
          at any time, and synthesize multi-speaker audio without re-analyzing
          your PDFs.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-xl">Podcast Configuration</CardTitle>
            <CardDescription>
              Sourced facts are clearly distinguished from illustrative
              analogies.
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
              <Label htmlFor="pod-title">Episode title</Label>
              <Input
                id="pod-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Diskusi Konsep Kedaulatan & Konstitusi"
                className="mt-1.5"
              />
            </div>

            <div>
              <Label>Source documents</Label>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {readyDocs.length === 0 ? (
                  <p className="text-sm text-ink-muted">
                    No ready PDFs available yet.
                  </p>
                ) : (
                  readyDocs.map((doc) => {
                    const checked = selectedDocIds.includes(doc.id);
                    return (
                      <label
                        key={doc.id}
                        className={`flex cursor-pointer items-center justify-between rounded-lg border p-2.5 text-sm ${
                          checked
                            ? "border-accent bg-accent-soft/25"
                            : "border-border-editorial"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleDoc(doc.id)}
                            className="h-4 w-4 accent-accent"
                          />
                          <span className="truncate">{doc.title}</span>
                        </span>
                        <span className="ml-2 font-mono text-xs text-ink-muted">
                          {doc.pageCount ?? "?"}p
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label htmlFor="pod-format">Format</Label>
                <select
                  id="pod-format"
                  value={format}
                  onChange={(e) => {
                    const val = e.target.value as (typeof PODCAST_FORMATS)[number]["id"];
                    setFormat(val);
                    if (val === "solo_tutor") setSpeakerCount(1);
                    else if (speakerCount === 1) setSpeakerCount(2);
                  }}
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  {PODCAST_FORMATS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="pod-lang">Language</Label>
                <select
                  id="pod-lang"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as "en" | "id")}
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="en">English (EN)</option>
                  <option value="id">Bahasa Indonesia (ID)</option>
                </select>
              </div>
              <div>
                <Label htmlFor="pod-dur">Target duration (min)</Label>
                <Input
                  id="pod-dur"
                  type="number"
                  min={2}
                  max={25}
                  value={targetDurationMin}
                  onChange={(e) =>
                    setTargetDurationMin(Math.max(2, Number(e.target.value) || 5))
                  }
                  className="mt-1.5"
                />
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-4">
              <div>
                <Label htmlFor="pod-speakers">Speakers</Label>
                <select
                  id="pod-speakers"
                  disabled={format === "solo_tutor"}
                  value={format === "solo_tutor" ? 1 : speakerCount}
                  onChange={(e) => setSpeakerCount(Number(e.target.value))}
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm disabled:opacity-50"
                >
                  <option value={1}>1 Speaker</option>
                  <option value={2}>2 Speakers</option>
                  <option value={3}>3 Speakers</option>
                </select>
              </div>
              <div>
                <Label htmlFor="pod-style">Speaking style</Label>
                <select
                  id="pod-style"
                  value={speakingStyle}
                  onChange={(e) => setSpeakingStyle(e.target.value)}
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="conversational">Conversational</option>
                  <option value="structured_lecture">Structured Lecture</option>
                  <option value="socratic">Socratic Q&amp;A</option>
                  <option value="energetic_brief">Energetic Brief</option>
                </select>
              </div>
              <div>
                <Label htmlFor="pod-depth">Depth</Label>
                <select
                  id="pod-depth"
                  value={explanationDepth}
                  onChange={(e) => setExplanationDepth(e.target.value)}
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="concise">Concise</option>
                  <option value="balanced">Balanced</option>
                  <option value="thorough">Thorough</option>
                </select>
              </div>
              <div>
                <Label htmlFor="pod-speed">Speed ({speakingSpeed}x)</Label>
                <select
                  id="pod-speed"
                  value={speakingSpeed}
                  onChange={(e) => setSpeakingSpeed(Number(e.target.value))}
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value={0.85}>0.85x (Slower)</option>
                  <option value={1.0}>1.0x (Normal)</option>
                  <option value={1.15}>1.15x (Brisk)</option>
                  <option value={1.25}>1.25x (Fast)</option>
                </select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="pod-aud">Audience level</Label>
                <select
                  id="pod-aud"
                  value={audienceLevel}
                  onChange={(e) => setAudienceLevel(e.target.value)}
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="high_school">High School</option>
                  <option value="university">University</option>
                  <option value="graduate">Graduate / Research</option>
                  <option value="general">General Learner</option>
                </select>
              </div>
              <div className="flex items-end pb-2">
                <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                  <input
                    type="checkbox"
                    checked={includeIntroOutro}
                    onChange={(e) => setIncludeIntroOutro(e.target.checked)}
                    className="h-4 w-4 accent-accent"
                  />
                  Include topic intro &amp; summary outro
                </label>
              </div>
            </div>

            <div className="flex justify-end border-t border-border-editorial pt-4">
              <Button
                type="button"
                disabled={
                  selectedDocIds.length === 0 || createMutation.isPending
                }
                onClick={() => {
                  setErrorMsg(null);
                  createMutation.mutate();
                }}
              >
                {createMutation.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Writing script...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Generate Podcast Script
                  </>
                )}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-xl">Saved Episodes</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {pastPodcasts.length === 0 ? (
              <p className="text-sm text-ink-muted">
                No podcast episodes created in this workspace yet.
              </p>
            ) : (
              pastPodcasts.map((pod) => (
                <Link
                  key={pod.id}
                  href={`/workspaces/${workspaceId}/podcasts/${pod.id}`}
                  className="block rounded-lg border border-border-editorial p-3 hover:border-accent"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-ink">
                      {pod.title}
                    </span>
                    <Badge tone={pod.status === "ready" ? "success" : "accent"}>
                      {pod.status}
                    </Badge>
                  </div>
                  <p className="mt-1 font-mono text-xs text-ink-muted">
                    <Headphones className="mr-1 inline h-3 w-3" />
                    {pod.format} · {Math.round(pod.totalEstimatedSec / 60)}m ·{" "}
                    {formatRelativeDate(pod.createdAt)}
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
