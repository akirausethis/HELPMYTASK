"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2, PenTool, Sparkles } from "lucide-react";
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
import { Input, Label, Textarea } from "@/components/ui/input";

interface ReadyDoc {
  id: string;
  title: string;
  pageCount: number | null;
}

interface AssignmentSummary {
  id: string;
  title: string;
  language: string;
  minPages: number;
  maxPages: number;
  paperSize: string;
  createdAt: string;
}

export function AssignmentSetupView({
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
  const [minPages, setMinPages] = useState(2);
  const [maxPages, setMaxPages] = useState(4);
  const [paperSize, setPaperSize] = useState<"double_folio" | "folio_f4" | "a4">(
    "double_folio"
  );
  const [folioLayout, setFolioLayout] = useState<
    "double_folio_folded" | "single_sheet"
  >("double_folio_folded");
  const [isDoubleSided, setIsDoubleSided] = useState(true);
  const [handwritingSize, setHandwritingSize] = useState<
    "small" | "medium" | "large"
  >("medium");
  const [lineSpacing, setLineSpacing] = useState<"tight" | "normal" | "wide">(
    "normal"
  );
  const [writingDensity, setWritingDensity] = useState<
    "compact" | "balanced" | "spacious"
  >("balanced");
  const [academicTone, setAcademicTone] = useState<
    "formal" | "analytical" | "explanatory"
  >("formal");
  const [explanationDepth, setExplanationDepth] = useState<
    "concise" | "balanced" | "thorough"
  >("thorough");
  const [citationStyle, setCitationStyle] = useState<
    "apa" | "ieee" | "chicago" | "inline_page"
  >("apa");
  const [sectionsText, setSectionsText] = useState(
    "Pendahuluan, Landasan Teori, Pembahasan & Analisis, Kesimpulan"
  );
  const [lecturerRequirements, setLecturerRequirements] = useState("");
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

  const { data: assignmentsData } = useQuery<{ items: AssignmentSummary[] }>({
    queryKey: ["workspace-assignments", workspaceId],
    queryFn: async () => {
      const res = await fetch(`/api/assignments?workspaceId=${workspaceId}`);
      if (!res.ok) throw new Error("Failed loading assignments");
      return res.json();
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      if (selectedDocIds.length === 0) {
        throw new Error("Select at least one ready document.");
      }

      const requiredSections = sectionsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await fetch("/api/assignments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          title: title.trim() || `Tugas Terstruktur — ${workspaceTitle}`,
          documentIds: selectedDocIds,
          language,
          minPages,
          maxPages: Math.max(minPages, maxPages),
          paperSize,
          folioLayout,
          isDoubleSided,
          handwritingSize,
          lineSpacing,
          writingDensity,
          academicTone,
          explanationDepth,
          requiredSections:
            requiredSections.length > 0 ? requiredSections : ["Pembahasan"],
          citationStyle,
          lecturerRequirements,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || "Failed creating assignment");
      }
      return body.assignmentId as string;
    },
    onSuccess: (assignmentId) => {
      router.push(`/workspaces/${workspaceId}/assignments/${assignmentId}`);
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const readyDocs = docsData?.items ?? [];
  const pastAssignments = assignmentsData?.items ?? [];

  const toggleDoc = (docId: string) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((x) => x !== docId) : [...prev, docId]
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
          Assignment Writer — Double Folio
        </h1>
        <p className="mt-1 text-sm text-ink-muted">
          Plan and draft source-grounded academic assignments calibrated to
          configurable handwritten folio page estimates.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-xl">Assignment Configuration</CardTitle>
            <CardDescription>
              Page counts are estimates calibrated to your paper and handwriting
              parameters—never padded with fluff or fabricated citations.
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
              <Label htmlFor="as-title">Assignment title</Label>
              <Input
                id="as-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Analisis Prinsip Pemisahan Kekuasaan di Indonesia"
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
                        <span className="ml-2 shrink-0 font-mono text-xs text-ink-muted">
                          {doc.pageCount ?? "?"}p
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-4">
              <div>
                <Label htmlFor="as-min">Min pages</Label>
                <Input
                  id="as-min"
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="30"
                  value={minPages}
                  onChange={(e) => setMinPages(Number(e.target.value) || 1)}
                  className="mt-1.5"
                />
              </div>
              <div>
                <Label htmlFor="as-max">Max pages</Label>
                <Input
                  id="as-max"
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="30"
                  value={maxPages}
                  onChange={(e) => setMaxPages(Number(e.target.value) || 2)}
                  className="mt-1.5"
                />
              </div>
              <div>
                <Label htmlFor="as-lang">Language</Label>
                <select
                  id="as-lang"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as "en" | "id")}
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="id">Indonesian (ID)</option>
                  <option value="en">English (EN)</option>
                </select>
              </div>
              <div>
                <Label htmlFor="as-cite">Citation style</Label>
                <select
                  id="as-cite"
                  value={citationStyle}
                  onChange={(e) =>
                    setCitationStyle(
                      e.target.value as "apa" | "ieee" | "chicago" | "inline_page"
                    )
                  }
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="apa">APA</option>
                  <option value="ieee">IEEE</option>
                  <option value="chicago">Chicago</option>
                  <option value="inline_page">Inline Page</option>
                </select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label htmlFor="as-paper">Paper size</Label>
                <select
                  id="as-paper"
                  value={paperSize}
                  onChange={(e) =>
                    setPaperSize(
                      e.target.value as "double_folio" | "folio_f4" | "a4"
                    )
                  }
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="double_folio">Double Folio (F4 Folded)</option>
                  <option value="folio_f4">Folio F4 (215×330mm)</option>
                  <option value="a4">A4 (210×297mm)</option>
                </select>
              </div>
              <div>
                <Label htmlFor="as-layout">Folio layout</Label>
                <select
                  id="as-layout"
                  value={folioLayout}
                  onChange={(e) =>
                    setFolioLayout(
                      e.target.value as "double_folio_folded" | "single_sheet"
                    )
                  }
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="double_folio_folded">
                    Double Folio Folded (4 pages/sheet)
                  </option>
                  <option value="single_sheet">Single Sheet</option>
                </select>
              </div>
              <div className="flex items-end pb-2">
                <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                  <input
                    type="checkbox"
                    checked={isDoubleSided}
                    onChange={(e) => setIsDoubleSided(e.target.checked)}
                    className="h-4 w-4 accent-accent"
                  />
                  Double-sided (bolak-balik)
                </label>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <Label htmlFor="as-hw">Handwriting size</Label>
                <select
                  id="as-hw"
                  value={handwritingSize}
                  onChange={(e) =>
                    setHandwritingSize(
                      e.target.value as "small" | "medium" | "large"
                    )
                  }
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="small">Small (~10.5 words/line)</option>
                  <option value="medium">Medium (~8.5 words/line)</option>
                  <option value="large">Large (~6.5 words/line)</option>
                </select>
              </div>
              <div>
                <Label htmlFor="as-ls">Line spacing</Label>
                <select
                  id="as-ls"
                  value={lineSpacing}
                  onChange={(e) =>
                    setLineSpacing(
                      e.target.value as "tight" | "normal" | "wide"
                    )
                  }
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="tight">Tight (every line)</option>
                  <option value="normal">Normal</option>
                  <option value="wide">Wide (skip a line)</option>
                </select>
              </div>
              <div>
                <Label htmlFor="as-den">Writing density</Label>
                <select
                  id="as-den"
                  value={writingDensity}
                  onChange={(e) =>
                    setWritingDensity(
                      e.target.value as "compact" | "balanced" | "spacious"
                    )
                  }
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="compact">Compact</option>
                  <option value="balanced">Balanced</option>
                  <option value="spacious">Spacious</option>
                </select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="as-tone">Academic tone</Label>
                <select
                  id="as-tone"
                  value={academicTone}
                  onChange={(e) =>
                    setAcademicTone(
                      e.target.value as "formal" | "analytical" | "explanatory"
                    )
                  }
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="formal">Formal</option>
                  <option value="analytical">Analytical</option>
                  <option value="explanatory">Explanatory</option>
                </select>
              </div>
              <div>
                <Label htmlFor="as-depth">Explanation depth</Label>
                <select
                  id="as-depth"
                  value={explanationDepth}
                  onChange={(e) =>
                    setExplanationDepth(
                      e.target.value as "concise" | "balanced" | "thorough"
                    )
                  }
                  className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
                >
                  <option value="concise">Concise</option>
                  <option value="balanced">Balanced</option>
                  <option value="thorough">Thorough</option>
                </select>
              </div>
            </div>

            <div>
              <Label htmlFor="as-sec">Required sections (comma-separated)</Label>
              <Input
                id="as-sec"
                value={sectionsText}
                onChange={(e) => setSectionsText(e.target.value)}
                className="mt-1.5"
              />
            </div>

            <div>
              <Label htmlFor="as-req">
                Additional lecturer requirements (optional)
              </Label>
              <Textarea
                id="as-req"
                value={lecturerRequirements}
                onChange={(e) => setLecturerRequirements(e.target.value)}
                placeholder="e.g., Wajib menyertakan perbandingan pasal dan studi kasus singkat dari modul."
                className="mt-1.5"
              />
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
                    Generating draft...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Generate Grounded Draft
                  </>
                )}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-xl">Saved Assignments</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {pastAssignments.length === 0 ? (
              <p className="text-sm text-ink-muted">
                No assignment drafts created in this workspace yet.
              </p>
            ) : (
              pastAssignments.map((item) => (
                <Link
                  key={item.id}
                  href={`/workspaces/${workspaceId}/assignments/${item.id}`}
                  className="block rounded-lg border border-border-editorial p-3 hover:border-accent"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-ink">
                      {item.title}
                    </span>
                    <Badge tone="neutral">
                      {item.minPages}–{item.maxPages}p
                    </Badge>
                  </div>
                  <p className="mt-1 font-mono text-xs text-ink-muted">
                    <PenTool className="mr-1 inline h-3 w-3" />
                    {item.paperSize} · {formatRelativeDate(item.createdAt)}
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
