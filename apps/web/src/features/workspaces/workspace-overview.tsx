"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Archive,
  ArrowUpRight,
  BookOpenCheck,
  CheckSquare,
  Clock,
  FileText,
  FileUp,
  Film,
  Headphones,
  Loader2,
  Mic,
  PenTool,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  Trash2,
} from "lucide-react";
import type {
  SharedKnowledgeRepresentation,
  WorkspaceDto,
} from "@helpmytask/core";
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
import { EmptyState } from "@/components/ui/empty-state";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";

const editSchema = z.object({
  title: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500),
  defaultLanguage: z.enum(["en", "id"]),
});

type EditValues = z.infer<typeof editSchema>;

interface DocumentListItem {
  id: string;
  workspaceId: string;
  title: string;
  originalFilename: string;
  fileSizeBytes: number;
  pageCount: number | null;
  detectedLanguage: string | null;
  ingestionStatus: string;
  ocrPagesCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

interface SearchResultItem {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  pageStart: number;
  pageEnd: number;
  sectionHeading: string | null;
  content: string;
  similarity: number | null;
}

const PROCESSING_STATUSES = new Set([
  "uploading",
  "uploaded",
  "extracting",
  "ocr_running",
  "chunking",
  "embedding",
  "understanding",
]);

export function WorkspaceOverview({
  initialWorkspace,
}: {
  initialWorkspace: WorkspaceDto;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [searchInput, setSearchInput] = useState("");
  const [activeSearchQuery, setActiveSearchQuery] = useState("");
  const [knowledgeResult, setKnowledgeResult] = useState<{
    cached: boolean;
    modelId: string;
    knowledge: SharedKnowledgeRepresentation;
  } | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<EditValues>({
    resolver: zodResolver(editSchema),
    defaultValues: {
      title: workspace.title,
      description: workspace.description ?? "",
      defaultLanguage: workspace.defaultLanguage,
    },
  });

  const { data: docsData, isLoading: docsLoading } = useQuery<{
    items: DocumentListItem[];
  }>({
    queryKey: ["documents", workspace.id],
    queryFn: async () => {
      const res = await fetch(
        `/api/documents?workspaceId=${workspace.id}&pageSize=50`
      );
      if (!res.ok) throw new Error("Failed to load workspace documents");
      return res.json();
    },
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      return items.some((d) => PROCESSING_STATUSES.has(d.ingestionStatus))
        ? 2500
        : false;
    },
  });

  const { data: flashcardSetsData } = useQuery<{
    items: Array<{
      id: string;
      title: string;
      status: string;
      cardCount: number;
      createdAt: string;
    }>;
  }>({
    queryKey: ["workspace-flashcards", workspace.id],
    queryFn: async () => {
      const res = await fetch(`/api/flashcards?workspaceId=${workspace.id}`);
      if (!res.ok) throw new Error("Failed loading flashcard sets");
      return res.json();
    },
  });

  const { data: quizzesData } = useQuery<{
    items: Array<{
      id: string;
      title: string;
      status: string;
      questionCount: number;
      createdAt: string;
    }>;
  }>({
    queryKey: ["workspace-quizzes", workspace.id],
    queryFn: async () => {
      const res = await fetch(`/api/quizzes?workspaceId=${workspace.id}`);
      if (!res.ok) throw new Error("Failed loading quizzes");
      return res.json();
    },
  });

  const {
    data: searchData,
    isFetching: searchLoading,
    isError: searchIsError,
    error: searchError,
  } = useQuery<{
    mode: "semantic_pgvector" | "keyword";
    results: SearchResultItem[];
  }>({
    queryKey: [
      "knowledge-search",
      workspace.id,
      activeSearchQuery,
      selectedDocIds,
    ],
    enabled: activeSearchQuery.trim().length > 0,
    queryFn: async () => {
      const params = new URLSearchParams({
        workspaceId: workspace.id,
        q: activeSearchQuery.trim(),
      });
      if (selectedDocIds.length > 0) {
        params.set("documentIds", selectedDocIds.join(","));
      }
      const res = await fetch(`/api/knowledge?${params.toString()}`);
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Search failed");
      }
      return res.json();
    },
  });

  const synthesizeMutation = useMutation({
    mutationFn: async (docIds: string[]) => {
      const res = await fetch("/api/knowledge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: workspace.id,
          documentIds: docIds,
          language: workspace.defaultLanguage,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(
          body?.error?.message || "Failed to synthesize shared knowledge"
        );
      }
      return body as {
        cached: boolean;
        modelId: string;
        knowledge: SharedKnowledgeRepresentation;
      };
    },
    onSuccess: (res) => {
      setActionError(null);
      setKnowledgeResult(res);
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const deleteDocMutation = useMutation({
    mutationFn: async (docId: string) => {
      const res = await fetch(`/api/documents/${docId}`, { method: "DELETE" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Failed to remove document");
      }
    },
    onSuccess: (_data, docId) => {
      setSelectedDocIds((prev) => prev.filter((id) => id !== docId));
      queryClient.invalidateQueries({ queryKey: ["documents", workspace.id] });
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const reprocessDocMutation = useMutation({
    mutationFn: async (docId: string) => {
      const res = await fetch(`/api/documents/${docId}/processing`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retry" }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Failed to restart extraction");
      }
    },
    onSuccess: () => {
      setActionError(null);
      queryClient.invalidateQueries({ queryKey: ["documents", workspace.id] });
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const updateMutation = useMutation({
    mutationFn: async (
      payload: Partial<EditValues> & { archived?: boolean }
    ) => {
      const res = await fetch(`/api/workspaces/${workspace.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || "Failed to update workspace");
      }
      return body.workspace as WorkspaceDto;
    },
    onSuccess: (updated) => {
      setActionError(null);
      setWorkspace((prev) => ({ ...prev, ...updated }));
      setIsEditOpen(false);
      queryClient.invalidateQueries({ queryKey: ["workspaces"] });
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/workspaces/${workspace.id}`, {
        method: "DELETE",
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(body?.error?.message || "Failed to delete workspace");
      }
      return body;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["workspaces"] });
      router.push("/dashboard");
      router.refresh();
    },
    onError: (err: Error) => setActionError(err.message),
  });

  const docs = docsData?.items ?? [];
  const readyDocs = docs.filter((d) => d.ingestionStatus === "ready");
  const flashcardSets = flashcardSetsData?.items ?? [];
  const quizzes = quizzesData?.items ?? [];
  const canEdit = workspace.role === "owner" || workspace.role === "editor";
  const isOwner = workspace.role === "owner";

  const toggleDocSelection = (docId: string) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId)
        ? prev.filter((id) => id !== docId)
        : [...prev, docId]
    );
  };

  const studioLaunchers = [
    {
      href: `/workspaces/${workspace.id}/active-recall`,
      title: "Active Recall",
      subtitle: "Timed study & verbal evaluation",
      icon: Mic,
      featured: true,
    },
    {
      href: `/workspaces/${workspace.id}/assignments`,
      title: "Assignment Writer",
      subtitle: "Double-folio drafts & estimator",
      icon: PenTool,
      terracotta: true,
    },
    {
      href: `/workspaces/${workspace.id}/generate`,
      title: "Flashcards & Quizzes",
      subtitle: `${flashcardSets.length} decks · ${quizzes.length} quizzes`,
      icon: CheckSquare,
    },
    {
      href: `/workspaces/${workspace.id}/podcasts`,
      title: "AI Podcast",
      subtitle: "Scripts & narrated lessons",
      icon: Headphones,
    },
    {
      href: `/workspaces/${workspace.id}/visual-learning`,
      title: "Visual Learning",
      subtitle: "Storyboards & slide videos",
      icon: Film,
    },
  ];

  return (
    <div className="space-y-8">
      {/* Editorial Workspace Banner */}
      <section className="rounded-3xl border border-border-editorial bg-surface p-6 shadow-editorial sm:p-7">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-start">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                tone={
                  workspace.defaultLanguage === "id" ? "terracotta" : "accent"
                }
              >
                {workspace.defaultLanguage === "id"
                  ? "Bahasa Indonesia"
                  : "English"}
              </Badge>
              <Badge tone={workspace.archivedAt ? "warning" : "success"}>
                {workspace.archivedAt ? "Archived" : "Active"}
              </Badge>
              <Badge tone="neutral">
                {docs.length} {docs.length === 1 ? "PDF" : "PDFs"}
              </Badge>
            </div>
            <h1 className="heading-section mt-3 font-serif font-semibold text-ink">
              {workspace.title}
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-muted">
              {workspace.description ||
                "Upload course PDFs below to unlock page-cited search, active recall, flashcards, and double-folio drafts."}
            </p>
            <p className="mt-3 font-mono text-xs text-ink-muted">
              Created {formatRelativeDate(workspace.createdAt)} · Role:{" "}
              {workspace.role}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canEdit ? (
              <Link
                href={`/workspaces/${workspace.id}/upload`}
                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-accent-hover"
              >
                <FileUp className="h-4 w-4" aria-hidden="true" />
                Upload PDFs
              </Link>
            ) : null}
            <Link
              href={`/workspaces/${workspace.id}/history`}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-border-editorial bg-canvas px-3.5 py-2 text-xs font-semibold text-ink transition-colors hover:bg-subtle"
            >
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              Jobs
            </Link>
            {canEdit ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setIsEditOpen(true)}
                >
                  <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Edit
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={updateMutation.isPending}
                  onClick={() =>
                    updateMutation.mutate({ archived: !workspace.archivedAt })
                  }
                >
                  <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                  {workspace.archivedAt ? "Unarchive" : "Archive"}
                </Button>
                {isOwner ? (
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    onClick={() => setIsDeleteOpen(true)}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Delete
                  </Button>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      </section>

      {actionError ? (
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-danger"
        >
          {actionError}
        </div>
      ) : null}

      {/* Five Integrated Study Studios Launcher Grid */}
      <section aria-label="Study studios" className="space-y-3">
        <div className="flex items-center justify-between">
          <p className="font-mono text-xs font-semibold tracking-widest text-ink-muted uppercase">
            Study Studios
          </p>
          <span className="text-xs text-ink-muted">
            All modes share your selected source PDFs
          </span>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
          {studioLaunchers.map((studio) => {
            const Icon = studio.icon;
            if (studio.featured) {
              return (
                <Link
                  key={studio.title}
                  href={studio.href}
                  className="group bg-forest-dots flex flex-col justify-between rounded-2xl bg-forest-deep p-4 text-[#FAF8F3] shadow-editorial transition-all duration-150 hover:-translate-y-0.5 hover:shadow-editorial-lg"
                >
                  <div className="flex items-center justify-between">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FAF8F3]/12 text-[#E0A98A]">
                      <Icon className="h-4.5 w-4.5" aria-hidden="true" />
                    </span>
                    <ArrowUpRight className="h-4 w-4 text-[#A9D5BE] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                  </div>
                  <div className="mt-4">
                    <p className="font-serif text-lg font-semibold leading-snug">
                      {studio.title}
                    </p>
                    <p className="mt-1 text-xs text-[#C9D3CD]">
                      {studio.subtitle}
                    </p>
                  </div>
                </Link>
              );
            }

            return (
              <Link
                key={studio.title}
                href={studio.href}
                className="group flex flex-col justify-between rounded-2xl border border-border-editorial bg-surface p-4 shadow-editorial transition-all duration-150 hover:-translate-y-0.5 hover:border-accent/50 hover:shadow-editorial-lg"
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                      studio.terracotta
                        ? "bg-terracotta-soft text-terracotta"
                        : "bg-accent-soft text-accent"
                    }`}
                  >
                    <Icon className="h-4.5 w-4.5" aria-hidden="true" />
                  </span>
                  <ArrowUpRight className="h-4 w-4 text-ink-muted transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent" />
                </div>
                <div className="mt-4">
                  <p className="font-serif text-lg font-semibold leading-snug text-ink group-hover:text-accent">
                    {studio.title}
                  </p>
                  <p className="mt-1 text-xs text-ink-muted">
                    {studio.subtitle}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Main 2-Column Workspace Layout */}
      <div className="grid gap-7 lg:grid-cols-[1.4fr_1fr] lg:items-start">
        {/* Left Column: Source PDF Library & Cross-Document Search */}
        <div className="space-y-7">
          <section className="space-y-4">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h2 className="font-serif text-2xl font-semibold text-ink">
                  Source Documents
                </h2>
                <p className="text-sm text-ink-muted">
                  Check one or multiple ready PDFs to analyze or search inside
                  them.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {readyDocs.length > 0 ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setSelectedDocIds(
                        selectedDocIds.length === readyDocs.length
                          ? []
                          : readyDocs.map((d) => d.id)
                      )
                    }
                  >
                    {selectedDocIds.length === readyDocs.length
                      ? "Clear"
                      : `Select all (${readyDocs.length})`}
                  </Button>
                ) : null}

                <Button
                  type="button"
                  size="sm"
                  disabled={
                    selectedDocIds.length === 0 || synthesizeMutation.isPending
                  }
                  onClick={() => synthesizeMutation.mutate(selectedDocIds)}
                >
                  {synthesizeMutation.isPending ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Analyzing...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      Synthesize ({selectedDocIds.length})
                    </>
                  )}
                </Button>
              </div>
            </div>

            {docsLoading ? (
              <Card className="h-36 animate-pulse bg-subtle/45" />
            ) : docs.length === 0 ? (
              <EmptyState
                icon={<FileText className="h-5 w-5" />}
                title="No PDFs uploaded yet"
                description="Upload lecture PDFs, articles, or textbook chapters. Text and page previews are extracted automatically."
                action={
                  canEdit ? (
                    <Link
                      href={`/workspaces/${workspace.id}/upload`}
                      className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-accent-hover"
                    >
                      <FileUp className="h-4 w-4" aria-hidden="true" />
                      Upload your first PDF
                    </Link>
                  ) : undefined
                }
              />
            ) : (
              <div className="space-y-3">
                {docs.map((doc) => {
                  const isReady = doc.ingestionStatus === "ready";
                  const isSelected = selectedDocIds.includes(doc.id);

                  return (
                    <Card
                      key={doc.id}
                      className={`transition-colors ${
                        isSelected
                          ? "border-accent bg-accent-soft/25"
                          : "hover:border-ink/20"
                      }`}
                    >
                      <CardContent className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center">
                        <div className="flex min-w-0 items-start gap-3">
                          <input
                            type="checkbox"
                            disabled={!isReady}
                            checked={isSelected}
                            onChange={() => toggleDocSelection(doc.id)}
                            aria-label={`Select ${doc.title}`}
                            className="mt-1 h-4 w-4 rounded border-border-editorial accent-accent disabled:opacity-40"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <Link
                                href={`/workspaces/${workspace.id}/documents/${doc.id}`}
                                className="truncate font-semibold text-ink transition-colors hover:text-accent hover:underline"
                              >
                                {doc.title}
                              </Link>
                              <Badge
                                tone={
                                  doc.ingestionStatus === "ready"
                                    ? "success"
                                    : doc.ingestionStatus === "failed"
                                    ? "danger"
                                    : "accent"
                                }
                              >
                                {doc.ingestionStatus}
                              </Badge>
                              {doc.detectedLanguage ? (
                                <Badge tone="neutral">
                                  {doc.detectedLanguage.toUpperCase()}
                                </Badge>
                              ) : null}
                            </div>
                            <p className="mt-1 font-mono text-xs text-ink-muted">
                              {doc.originalFilename} ·{" "}
                              {(doc.fileSizeBytes / (1024 * 1024)).toFixed(2)}{" "}
                              MB
                              {doc.pageCount ? ` · ${doc.pageCount} pages` : ""}
                              {doc.ocrPagesCount > 0
                                ? ` · ${doc.ocrPagesCount} OCR`
                                : ""}
                            </p>
                            {doc.errorMessage ? (
                              <p className="mt-1.5 text-xs font-medium text-danger">
                                {doc.errorMessage}
                              </p>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          {canEdit && !isReady ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={reprocessDocMutation.isPending}
                              onClick={() => reprocessDocMutation.mutate(doc.id)}
                            >
                              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                              Reprocess
                            </Button>
                          ) : null}
                          <Link
                            href={`/workspaces/${workspace.id}/documents/${doc.id}`}
                            className="inline-flex min-h-9 items-center rounded-xl border border-border-editorial bg-canvas px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-subtle"
                          >
                            Open viewer
                          </Link>
                          {canEdit ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={`Delete ${doc.title}`}
                              disabled={deleteDocMutation.isPending}
                              onClick={() => deleteDocMutation.mutate(doc.id)}
                            >
                              <Trash2 className="h-4 w-4 text-ink-muted hover:text-danger" />
                            </Button>
                          ) : null}
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </section>

          {/* Search Across Uploaded Materials */}
          <Card>
            <CardHeader>
              <CardTitle>Search Across Materials</CardTitle>
              <CardDescription>
                Locate exact page excerpts, definitions, or terminology across
                your uploaded PDFs.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setActiveSearchQuery(searchInput);
                }}
                className="flex flex-col gap-2.5 sm:flex-row"
              >
                <div className="relative flex-1">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-ink-muted"
                    aria-hidden="true"
                  />
                  <Input
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder={
                      selectedDocIds.length > 0
                        ? `Search inside ${selectedDocIds.length} selected PDFs...`
                        : "Search concepts, definitions, or terms..."
                    }
                    className="pl-10"
                  />
                </div>
                <Button
                  type="submit"
                  disabled={!searchInput.trim() || searchLoading}
                >
                  {searchLoading ? "Searching..." : "Search"}
                </Button>
              </form>

              {searchIsError ? (
                <p className="text-sm font-medium text-danger">
                  {(searchError as Error)?.message || "Search failed."}
                </p>
              ) : null}

              {searchData ? (
                <div className="space-y-3 pt-1">
                  <div className="flex items-center justify-between text-xs text-ink-muted">
                    <span>
                      {searchData.results.length} excerpts for &ldquo;
                      {activeSearchQuery}&rdquo;
                    </span>
                    <Badge tone="neutral">{searchData.mode}</Badge>
                  </div>
                  {searchData.results.length === 0 ? (
                    <div className="rounded-xl border border-border-editorial bg-canvas p-4 text-sm text-ink-muted">
                      No matching excerpts found yet. Ensure your PDFs have
                      finished processing.
                    </div>
                  ) : (
                    searchData.results.map((hit) => (
                      <div
                        key={hit.chunkId}
                        className="rounded-xl border border-border-editorial bg-canvas p-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Link
                            href={`/workspaces/${workspace.id}/documents/${hit.documentId}?page=${hit.pageStart}`}
                            className="text-sm font-semibold text-accent hover:underline"
                          >
                            {hit.documentTitle} · p.{hit.pageStart}
                            {hit.pageEnd !== hit.pageStart
                              ? `–${hit.pageEnd}`
                              : ""}
                          </Link>
                          {hit.similarity !== null ? (
                            <Badge tone="accent">
                              {(hit.similarity * 100).toFixed(0)}% match
                            </Badge>
                          ) : null}
                        </div>
                        {hit.sectionHeading ? (
                          <p className="mt-1 font-mono text-xs text-ink-muted">
                            {hit.sectionHeading}
                          </p>
                        ) : null}
                        <p className="mt-2 line-clamp-4 text-sm leading-relaxed text-ink">
                          {hit.content}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Shared Knowledge Output & Existing Study Sets */}
        <div className="space-y-6">
          {/* Shared Knowledge Panel */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BookOpenCheck
                    className="h-5 w-5 text-accent"
                    aria-hidden="true"
                  />
                  <CardTitle>Shared Knowledge</CardTitle>
                </div>
                {knowledgeResult ? (
                  <Badge tone="accent">
                    {knowledgeResult.cached ? "Cached" : "Fresh"}
                  </Badge>
                ) : null}
              </div>
              <CardDescription>
                Structured summary, topics, and definitions synthesized strictly
                from your selected PDFs.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {knowledgeResult ? (
                <div className="space-y-5 text-sm leading-relaxed text-ink">
                  <p>{knowledgeResult.knowledge.executiveSummary}</p>

                  {knowledgeResult.knowledge.mainTopics.length > 0 ? (
                    <div className="space-y-2">
                      <p className="font-mono text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
                        Main Topics
                      </p>
                      {knowledgeResult.knowledge.mainTopics.map((topic) => (
                        <div
                          key={topic.id}
                          className="rounded-xl border border-border-editorial bg-canvas p-3"
                        >
                          <p className="font-semibold text-ink">{topic.name}</p>
                          <p className="mt-1 text-xs text-ink-muted">
                            {topic.summary}
                          </p>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {topic.sourceRefs.map((ref, i) => (
                              <Link
                                key={i}
                                href={`/workspaces/${workspace.id}/documents/${ref.documentId}?page=${ref.pageNumber}`}
                                className="rounded-md bg-accent-soft px-1.5 py-0.5 font-mono text-[11px] text-accent hover:underline"
                              >
                                p.{ref.pageNumber}
                              </Link>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {knowledgeResult.knowledge.keyConcepts.length > 0 ? (
                    <div className="space-y-2">
                      <p className="font-mono text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
                        Key Definitions
                      </p>
                      {knowledgeResult.knowledge.keyConcepts
                        .slice(0, 5)
                        .map((c) => (
                          <div
                            key={c.id}
                            className="rounded-xl border border-border-editorial p-3"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-ink">
                                {c.term}
                              </span>
                              <Badge tone="neutral">{c.importance}</Badge>
                            </div>
                            <p className="mt-1 text-xs text-ink-muted">
                              {c.definition}
                            </p>
                          </div>
                        ))}
                    </div>
                  ) : null}

                  {knowledgeResult.knowledge.unreadableOrUncertainSections
                    .length > 0 ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-warning">
                      <p className="font-semibold">
                        Unreadable or Uncertain Sections
                      </p>
                      <ul className="mt-1 list-disc pl-4">
                        {knowledgeResult.knowledge.unreadableOrUncertainSections.map(
                          (sec, idx) => (
                            <li key={idx}>
                              Page {sec.pageNumber}: {sec.reason}
                            </li>
                          )
                        )}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-border-editorial bg-canvas/70 p-5 text-center">
                  <p className="text-sm font-medium text-ink">
                    No synthesis loaded yet
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                    Select one or more ready PDFs on the left and click{" "}
                    <span className="font-semibold text-ink">Synthesize</span>{" "}
                    to generate a page-cited overview.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Study Sets (Flashcards & Quizzes) */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle>Flashcards &amp; Quizzes</CardTitle>
                {canEdit ? (
                  <Link
                    href={`/workspaces/${workspace.id}/generate`}
                    className="text-xs font-semibold text-accent hover:underline"
                  >
                    + New set
                  </Link>
                ) : null}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <p className="font-mono text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
                  Flashcard Decks ({flashcardSets.length})
                </p>
                {flashcardSets.length === 0 ? (
                  <p className="mt-2 text-xs text-ink-muted">
                    No flashcard sets generated yet.
                  </p>
                ) : (
                  <div className="mt-2 space-y-2">
                    {flashcardSets.map((set) => (
                      <Link
                        key={set.id}
                        href={`/workspaces/${workspace.id}/flashcards/${set.id}`}
                        className="flex items-center justify-between rounded-xl border border-border-editorial bg-canvas p-3 text-sm transition-colors hover:border-accent"
                      >
                        <span className="truncate font-medium text-ink">
                          {set.title}
                        </span>
                        <Badge
                          tone={set.status === "ready" ? "success" : "accent"}
                        >
                          {set.cardCount} cards
                        </Badge>
                      </Link>
                    ))}
                  </div>
                )}
              </div>

              <div className="border-t border-border-editorial pt-4">
                <p className="font-mono text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
                  Quizzes ({quizzes.length})
                </p>
                {quizzes.length === 0 ? (
                  <p className="mt-2 text-xs text-ink-muted">
                    No quizzes generated yet.
                  </p>
                ) : (
                  <div className="mt-2 space-y-2">
                    {quizzes.map((quiz) => (
                      <Link
                        key={quiz.id}
                        href={`/workspaces/${workspace.id}/quizzes/${quiz.id}`}
                        className="flex items-center justify-between rounded-xl border border-border-editorial bg-canvas p-3 text-sm transition-colors hover:border-accent"
                      >
                        <span className="truncate font-medium text-ink">
                          {quiz.title}
                        </span>
                        <Badge
                          tone={quiz.status === "ready" ? "success" : "accent"}
                        >
                          {quiz.questionCount} Qs
                        </Badge>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <Modal
        open={isEditOpen}
        onClose={() => setIsEditOpen(false)}
        title="Edit Workspace"
      >
        <form
          onSubmit={handleSubmit((values) => updateMutation.mutate(values))}
          className="space-y-4"
        >
          <div>
            <Label htmlFor="edit-title">Title</Label>
            <Input id="edit-title" className="mt-1.5" {...register("title")} />
            {errors.title ? (
              <p className="mt-1.5 text-xs font-medium text-danger">
                {errors.title.message}
              </p>
            ) : null}
          </div>

          <div>
            <Label htmlFor="edit-desc">Description</Label>
            <Textarea
              id="edit-desc"
              className="mt-1.5"
              {...register("description")}
            />
          </div>

          <div>
            <Label htmlFor="edit-lang">Default language</Label>
            <select
              id="edit-lang"
              className="mt-1.5 flex min-h-11 w-full rounded-xl border border-border-editorial bg-surface px-3.5 text-sm text-ink"
              {...register("defaultLanguage")}
            >
              <option value="id">Bahasa Indonesia (ID)</option>
              <option value="en">English (EN)</option>
            </select>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIsEditOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={updateMutation.isPending}>
              {updateMutation.isPending ? "Saving..." : "Save changes"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={isDeleteOpen}
        onClose={() => setIsDeleteOpen(false)}
        title="Delete Workspace"
        description="This permanently deletes the workspace and all linked metadata."
      >
        <div className="flex justify-end gap-2.5 pt-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setIsDeleteOpen(false)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={deleteMutation.isPending}
            onClick={() => deleteMutation.mutate()}
          >
            {deleteMutation.isPending ? "Deleting..." : "Confirm delete"}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
