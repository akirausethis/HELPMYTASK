"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, CheckSquare, Layers, Loader2, Sparkles } from "lucide-react";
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

interface DocItem {
  id: string;
  title: string;
  pageCount: number | null;
  ingestionStatus: string;
}

const FLASHCARD_TYPES = [
  { id: "basic", label: "Basic" },
  { id: "qa", label: "Q & A" },
  { id: "definition", label: "Definition" },
  { id: "relationship", label: "Concept Relationship" },
  { id: "scenario", label: "Scenario" },
] as const;

const QUIZ_TYPES = [
  { id: "mcq", label: "Multiple Choice" },
  { id: "true_false", label: "True / False" },
  { id: "short_answer", label: "Short Answer" },
  { id: "essay", label: "Essay" },
  { id: "scenario", label: "Scenario" },
] as const;

export function GenerationHub({
  workspaceId,
  workspaceTitle,
  defaultLanguage,
}: {
  workspaceId: string;
  workspaceTitle: string;
  defaultLanguage: "en" | "id";
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"flashcards" | "quiz">("flashcards");
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const [language, setLanguage] = useState<"en" | "id">(defaultLanguage);
  const [count, setCount] = useState(10);
  const [difficulty, setDifficulty] = useState("mixed");
  const [cardTypes, setCardTypes] = useState<string[]>([
    "basic",
    "qa",
    "definition",
    "relationship",
    "scenario",
  ]);
  const [questionTypes, setQuestionTypes] = useState<string[]>([
    "mcq",
    "true_false",
    "short_answer",
    "scenario",
  ]);
  const [timeLimitMin, setTimeLimitMin] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const { data: docsData, isLoading } = useQuery<{ items: DocItem[] }>({
    queryKey: ["documents-ready", workspaceId],
    queryFn: async () => {
      const res = await fetch(
        `/api/documents?workspaceId=${workspaceId}&status=ready&pageSize=50`
      );
      if (!res.ok) throw new Error("Failed loading ready documents");
      return res.json();
    },
  });

  const generateMutation = useMutation({
    mutationFn: async () => {
      if (selectedDocIds.length === 0) {
        throw new Error("Select at least one ready document.");
      }

      const resolvedTitle =
        title.trim() ||
        `${mode === "flashcards" ? "Flashcards" : "Quiz"} — ${workspaceTitle}`;

      if (mode === "flashcards") {
        const res = await fetch("/api/flashcards", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            workspaceId,
            title: resolvedTitle,
            documentIds: selectedDocIds,
            language,
            cardCount: count,
            cardTypes,
            difficulty,
          }),
        });
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(body?.error?.message || "Generation failed");
        }
        return { kind: "flashcards" as const, id: body.flashcardSetId as string };
      }

      const timeLimitSec =
        timeLimitMin && Number(timeLimitMin) > 0
          ? Math.round(Number(timeLimitMin) * 60)
          : null;

      const res = await fetch("/api/quizzes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          title: resolvedTitle,
          documentIds: selectedDocIds,
          language,
          questionCount: count,
          questionTypes,
          difficulty,
          timeLimitSec,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || "Generation failed");
      }
      return { kind: "quiz" as const, id: body.quizId as string };
    },
    onSuccess: (res) => {
      if (res.kind === "flashcards") {
        router.push(`/workspaces/${workspaceId}/flashcards/${res.id}`);
      } else {
        router.push(`/workspaces/${workspaceId}/quizzes/${res.id}`);
      }
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const readyDocs = docsData?.items ?? [];

  const toggleDoc = (id: string) => {
    setSelectedDocIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleOption = (
    list: string[],
    setter: (next: string[]) => void,
    val: string
  ) => {
    if (list.includes(val)) {
      if (list.length > 1) setter(list.filter((x) => x !== val));
    } else {
      setter([...list, val]);
    }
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
          Generate Study Materials
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          Select verified source PDFs and configure source-grounded flashcards or
          quizzes.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-lg">1. Source Documents</CardTitle>
            <CardDescription>
              Only documents in <span className="font-mono">ready</span> status
              can be selected.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {isLoading ? (
              <div className="h-24 animate-pulse rounded bg-subtle/40" />
            ) : readyDocs.length === 0 ? (
              <div className="space-y-3 text-sm text-ink-muted">
                <p>No ready PDFs found in this workspace yet.</p>
                <Link
                  href={`/workspaces/${workspaceId}/upload`}
                  className="inline-flex text-xs font-medium text-accent underline"
                >
                  Upload PDFs first
                </Link>
              </div>
            ) : (
              readyDocs.map((doc) => {
                const checked = selectedDocIds.includes(doc.id);
                return (
                  <label
                    key={doc.id}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm transition-colors ${
                      checked
                        ? "border-accent bg-accent-soft/30"
                        : "border-border-editorial hover:bg-subtle/40"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleDoc(doc.id)}
                      className="mt-0.5 h-4 w-4 accent-accent"
                    />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-ink">
                        {doc.title}
                      </p>
                      <p className="font-mono text-xs text-ink-muted">
                        {doc.pageCount ?? "?"} pages
                      </p>
                    </div>
                  </label>
                );
              })
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="text-lg">2. Exercise Settings</CardTitle>
                <CardDescription>
                  Generated asynchronously via Inngest and validated with source
                  citations.
                </CardDescription>
              </div>

              <div className="inline-flex rounded-lg border border-border-editorial bg-subtle p-1 text-sm">
                <button
                  type="button"
                  onClick={() => setMode("flashcards")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
                    mode === "flashcards"
                      ? "bg-surface text-ink shadow-xs"
                      : "text-ink-muted"
                  }`}
                >
                  <Layers className="h-3.5 w-3.5" />
                  Flashcards
                </button>
                <button
                  type="button"
                  onClick={() => setMode("quiz")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium ${
                    mode === "quiz"
                      ? "bg-surface text-ink shadow-xs"
                      : "text-ink-muted"
                  }`}
                >
                  <CheckSquare className="h-3.5 w-3.5" />
                  Quiz
                </button>
              </div>
            </div>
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
              <Label htmlFor="gen-title">Title</Label>
              <Input
                id="gen-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  mode === "flashcards"
                    ? "e.g., Bab 2 Konsep Dasar — Flashcards"
                    : "e.g., Latihan UTS Hukum Tata Negara"
                }
                className="mt-1.5"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label htmlFor="gen-lang">Language</Label>
                <select
                  id="gen-lang"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as "en" | "id")}
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm text-ink"
                >
                  <option value="en">English (EN)</option>
                  <option value="id">Bahasa Indonesia (ID)</option>
                </select>
              </div>

              <div>
                <Label htmlFor="gen-count">
                  {mode === "flashcards" ? "Card count" : "Question count"}
                </Label>
                <Input
                  id="gen-count"
                  type="number"
                  min={3}
                  max={mode === "flashcards" ? 40 : 30}
                  value={count}
                  onChange={(e) => setCount(Number(e.target.value) || 10)}
                  className="mt-1.5"
                />
              </div>

              <div>
                <Label htmlFor="gen-diff">Difficulty</Label>
                <select
                  id="gen-diff"
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value)}
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm text-ink"
                >
                  <option value="mixed">Mixed</option>
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </div>
            </div>

            {mode === "flashcards" ? (
              <div>
                <Label>Card formats</Label>
                <div className="mt-2 flex flex-wrap gap-2">
                  {FLASHCARD_TYPES.map((t) => {
                    const active = cardTypes.includes(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() =>
                          toggleOption(cardTypes, setCardTypes, t.id)
                        }
                        className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                          active
                            ? "border-accent bg-accent-soft text-accent"
                            : "border-border-editorial bg-surface text-ink-muted"
                        }`}
                      >
                        {t.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <Label>Question formats</Label>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {QUIZ_TYPES.map((t) => {
                      const active = questionTypes.includes(t.id);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() =>
                            toggleOption(questionTypes, setQuestionTypes, t.id)
                          }
                          className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                            active
                              ? "border-accent bg-accent-soft text-accent"
                              : "border-border-editorial bg-surface text-ink-muted"
                          }`}
                        >
                          {t.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="max-w-xs">
                  <Label htmlFor="quiz-time">
                    Optional time limit (minutes)
                  </Label>
                  <Input
                    id="quiz-time"
                    type="number"
                    min={1}
                    max={120}
                    placeholder="Untimed"
                    value={timeLimitMin}
                    onChange={(e) => setTimeLimitMin(e.target.value)}
                    className="mt-1.5"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-border-editorial pt-4">
              <Badge tone="neutral">
                {selectedDocIds.length} source documents selected
              </Badge>
              <Button
                type="button"
                disabled={
                  selectedDocIds.length === 0 || generateMutation.isPending
                }
                onClick={() => {
                  setErrorMsg(null);
                  generateMutation.mutate();
                }}
              >
                {generateMutation.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Queueing job...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Generate {mode === "flashcards" ? "Flashcards" : "Quiz"}
                  </>
                )}
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
