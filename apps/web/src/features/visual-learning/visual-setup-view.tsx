"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Film, Loader2, Sparkles } from "lucide-react";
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

interface StoryboardSummary {
  id: string;
  title: string;
  language: string;
  status: string;
  visualStyle: string;
  aspectRatio: string;
  renderMode: string;
  targetDurationSec: number;
  createdAt: string;
}

export function VisualSetupView({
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
  const [targetDurationSec, setTargetDurationSec] = useState(90);
  const [audienceLevel, setAudienceLevel] = useState("university");
  const [visualStyle, setVisualStyle] = useState("editorial_diagram");
  const [explanationDepth, setExplanationDepth] = useState("balanced");
  const [narrationStyle, setNarrationStyle] = useState("clear_educator");
  const [aspectRatio, setAspectRatio] = useState<"16:9" | "9:16" | "1:1">(
    "16:9"
  );
  const [subtitleEnabled, setSubtitleEnabled] = useState(true);
  const [renderMode, setRenderMode] = useState<
    "ai_video" | "narrated_slides_fallback"
  >("ai_video");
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

  const { data: listData } = useQuery<{ items: StoryboardSummary[] }>({
    queryKey: ["workspace-visuals", workspaceId],
    queryFn: async () => {
      const res = await fetch(
        `/api/visual-learning?workspaceId=${workspaceId}`
      );
      if (!res.ok) throw new Error("Failed loading visual storyboards");
      return res.json();
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      if (selectedDocIds.length === 0) {
        throw new Error("Select at least one ready document.");
      }
      const res = await fetch("/api/visual-learning", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          title: title.trim() || `Visual Lesson — ${workspaceTitle}`,
          documentIds: selectedDocIds,
          language,
          targetDurationSec,
          audienceLevel,
          visualStyle,
          explanationDepth,
          narrationStyle,
          aspectRatio,
          subtitleEnabled,
          renderMode,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || "Failed creating storyboard");
      }
      return body.storyboardId as string;
    },
    onSuccess: (storyboardId) => {
      router.push(`/workspaces/${workspaceId}/visual-learning/${storyboardId}`);
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const readyDocs = docsData?.items ?? [];
  const pastItems = listData?.items ?? [];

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
          AI Visual Learning Studio
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          Build a source-grounded scene-by-scene storyboard first, review cost
          estimates, and render AI video clips or a narrated-slide alternative.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-xl">Storyboard Configuration</CardTitle>
            <CardDescription>
              Visuals are generated scene-by-scene for factual precision—never
              inventing diagrams or statistics.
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
              <Label htmlFor="vis-title">Lesson title</Label>
              <Input
                id="vis-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Mekanisme Checks and Balances"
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
                <Label htmlFor="vis-dur">Target duration (sec)</Label>
                <Input
                  id="vis-dur"
                  type="number"
                  min={20}
                  max={300}
                  value={targetDurationSec}
                  onChange={(e) =>
                    setTargetDurationSec(
                      Math.max(20, Number(e.target.value) || 60)
                    )
                  }
                  className="mt-1.5"
                />
              </div>
              <div>
                <Label htmlFor="vis-lang">Language</Label>
                <select
                  id="vis-lang"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as "en" | "id")}
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="en">English (EN)</option>
                  <option value="id">Bahasa Indonesia (ID)</option>
                </select>
              </div>
              <div>
                <Label htmlFor="vis-ar">Aspect ratio</Label>
                <select
                  id="vis-ar"
                  value={aspectRatio}
                  onChange={(e) =>
                    setAspectRatio(e.target.value as "16:9" | "9:16" | "1:1")
                  }
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="16:9">16:9 Landscape</option>
                  <option value="9:16">9:16 Vertical</option>
                  <option value="1:1">1:1 Square</option>
                </select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label htmlFor="vis-style">Visual style</Label>
                <select
                  id="vis-style"
                  value={visualStyle}
                  onChange={(e) => setVisualStyle(e.target.value)}
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="editorial_diagram">Editorial Diagram</option>
                  <option value="clean_whiteboard">Clean Whiteboard</option>
                  <option value="scientific_illustration">
                    Scientific Illustration
                  </option>
                  <option value="minimal_motion">Minimal Motion</option>
                </select>
              </div>
              <div>
                <Label htmlFor="vis-depth">Explanation depth</Label>
                <select
                  id="vis-depth"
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
                <Label htmlFor="vis-narr">Narration style</Label>
                <select
                  id="vis-narr"
                  value={narrationStyle}
                  onChange={(e) => setNarrationStyle(e.target.value)}
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="clear_educator">Clear Educator</option>
                  <option value="storytelling">Storytelling</option>
                  <option value="analytical_brief">Analytical Brief</option>
                </select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="vis-aud">Audience level</Label>
                <select
                  id="vis-aud"
                  value={audienceLevel}
                  onChange={(e) => setAudienceLevel(e.target.value)}
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="high_school">High School</option>
                  <option value="university">University</option>
                  <option value="graduate">Graduate</option>
                  <option value="general">General</option>
                </select>
              </div>
              <div>
                <Label htmlFor="vis-mode">Preferred render mode</Label>
                <select
                  id="vis-mode"
                  value={renderMode}
                  onChange={(e) =>
                    setRenderMode(
                      e.target.value as "ai_video" | "narrated_slides_fallback"
                    )
                  }
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="ai_video">
                    AI Video Clips (with slide fallback)
                  </option>
                  <option value="narrated_slides_fallback">
                    Narrated Slide Lesson (Alternative)
                  </option>
                </select>
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={subtitleEnabled}
                onChange={(e) => setSubtitleEnabled(e.target.checked)}
                className="h-4 w-4 accent-accent"
              />
              Generate synced .srt subtitles
            </label>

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
                    Planning storyboard...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Generate Storyboard
                  </>
                )}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-xl">Saved Storyboards</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {pastItems.length === 0 ? (
              <p className="text-sm text-ink-muted">
                No visual learning storyboards created yet.
              </p>
            ) : (
              pastItems.map((item) => (
                <Link
                  key={item.id}
                  href={`/workspaces/${workspaceId}/visual-learning/${item.id}`}
                  className="block rounded-lg border border-border-editorial p-3 hover:border-accent"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-ink">
                      {item.title}
                    </span>
                    <Badge
                      tone={item.status === "ready" ? "success" : "accent"}
                    >
                      {item.status}
                    </Badge>
                  </div>
                  <p className="mt-1 font-mono text-xs text-ink-muted">
                    <Film className="mr-1 inline h-3 w-3" />
                    {item.aspectRatio} · {item.targetDurationSec}s ·{" "}
                    {formatRelativeDate(item.createdAt)}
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
