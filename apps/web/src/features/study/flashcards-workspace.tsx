"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Plus,
  RotateCw,
  Shuffle,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { GenerationFailureNotice } from "@/components/ui/generation-failure-notice";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";

interface FlashcardItem {
  id: string;
  cardType: "basic" | "qa" | "definition" | "relationship" | "scenario";
  front: string;
  back: string;
  explanation: string;
  difficulty: "easy" | "medium" | "hard";
  topic: string;
  learningObjective: string;
  sourceDocumentId: string | null;
  sourcePage: number | null;
  sm2Repetitions: number;
  sm2IntervalDays: number;
  sm2EaseFactor: number;
  nextReviewAt: string | null;
  lastConfidence: "again" | "hard" | "good" | "easy" | null;
}

interface FlashcardsResponse {
  set: {
    id: string;
    workspaceId: string;
    generatedContentId?: string | null;
    title: string;
    language: string;
    status: string;
    cardCount: number;
    dueCount: number;
  };
  cards: FlashcardItem[];
}

export function FlashcardsWorkspace({
  workspaceId,
  setId,
}: {
  workspaceId: string;
  setId: string;
}) {
  const queryClient = useQueryClient();
  const [filterMode, setFilterMode] = useState<"all" | "difficult">("all");
  const [shuffledOrder, setShuffledOrder] = useState<string[] | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingCard, setEditingCard] = useState<FlashcardItem | null>(null);

  const [formFront, setFormFront] = useState("");
  const [formBack, setFormBack] = useState("");
  const [formExplanation, setFormExplanation] = useState("");
  const [formTopic, setFormTopic] = useState("");
  const [formDifficulty, setFormDifficulty] = useState<"easy" | "medium" | "hard">("medium");

  const { data, isLoading, isError, error } = useQuery<FlashcardsResponse>({
    queryKey: ["flashcard-set", setId],
    queryFn: async () => {
      const res = await fetch(`/api/flashcards?setId=${setId}`);
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message || "Failed loading flashcard set");
      }
      return res.json();
    },
    refetchInterval: (query) =>
      query.state.data?.set.status === "generating" ? 2500 : false,
  });

  const rateMutation = useMutation({
    mutationFn: async (params: {
      cardId: string;
      confidence: "again" | "hard" | "good" | "easy";
    }) => {
      const res = await fetch("/api/flashcards", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "rate-card",
          cardId: params.cardId,
          confidence: params.confidence,
        }),
      });
      if (!res.ok) throw new Error("Failed saving SM-2 rating");
      return res.json();
    },
    onSuccess: () => {
      setFlipped(false);
      setActiveIndex((idx) => idx + 1);
      queryClient.invalidateQueries({ queryKey: ["flashcard-set", setId] });
    },
  });

  const addMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/flashcards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          flashcardSetId: setId,
          cardType: "basic",
          front: formFront,
          back: formBack,
          explanation: formExplanation,
          difficulty: formDifficulty,
          topic: formTopic || "Manual",
        }),
      });
      if (!res.ok) throw new Error("Failed adding card");
    },
    onSuccess: () => {
      setIsAddOpen(false);
      setFormFront("");
      setFormBack("");
      setFormExplanation("");
      setFormTopic("");
      queryClient.invalidateQueries({ queryKey: ["flashcard-set", setId] });
    },
  });

  const editMutation = useMutation({
    mutationFn: async () => {
      if (!editingCard) return;
      const res = await fetch("/api/flashcards", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "edit-card",
          cardId: editingCard.id,
          front: formFront,
          back: formBack,
          explanation: formExplanation,
          difficulty: formDifficulty,
          topic: formTopic,
        }),
      });
      if (!res.ok) throw new Error("Failed editing card");
    },
    onSuccess: () => {
      setEditingCard(null);
      queryClient.invalidateQueries({ queryKey: ["flashcard-set", setId] });
    },
  });

  const deleteCardMutation = useMutation({
    mutationFn: async (cardId: string) => {
      const res = await fetch(`/api/flashcards?cardId=${cardId}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed deleting card");
    },
    onSuccess: () => {
      setFlipped(false);
      setActiveIndex(0);
      queryClient.invalidateQueries({ queryKey: ["flashcard-set", setId] });
    },
  });

  if (isLoading) {
    return <Card className="h-80 animate-pulse bg-subtle/40" />;
  }

  if (isError || !data) {
    return (
      <Card className="border-red-200 bg-red-50">
        <CardContent className="p-6 text-sm text-danger">
          {(error as Error)?.message || "Unable to load flashcard set."}
        </CardContent>
      </Card>
    );
  }

  const { set, cards } = data;

  let visibleCards = cards;
  if (filterMode === "difficult") {
    visibleCards = cards.filter(
      (c) =>
        c.lastConfidence === "again" ||
        c.lastConfidence === "hard" ||
        c.difficulty === "hard"
    );
  }

  if (shuffledOrder) {
    const orderMap = new Map(shuffledOrder.map((id, i) => [id, i]));
    visibleCards = [...visibleCards].sort(
      (a, b) => (orderMap.get(a.id) ?? 9999) - (orderMap.get(b.id) ?? 9999)
    );
  }

  const safeIndex =
    visibleCards.length > 0 ? activeIndex % visibleCards.length : 0;
  const activeCard = visibleCards[safeIndex] ?? null;

  const handleShuffle = () => {
    const ids = cards.map((c) => c.id);
    for (let i = ids.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    }
    setShuffledOrder(ids);
    setActiveIndex(0);
    setFlipped(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-border-editorial pb-5 sm:flex-row sm:items-start">
        <div>
          <Link
            href={`/workspaces/${workspaceId}`}
            className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to workspace
          </Link>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Badge tone={set.status === "ready" ? "success" : "accent"}>
              {set.status}
            </Badge>
            <Badge tone="neutral">{set.cardCount} cards</Badge>
            <Badge tone="warning">{set.dueCount} due for review</Badge>
          </div>
          <h1 className="mt-2 font-serif text-3xl font-semibold text-ink">
            {set.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              setFilterMode((m) => (m === "all" ? "difficult" : "all"));
              setActiveIndex(0);
              setFlipped(false);
            }}
          >
            {filterMode === "difficult"
              ? "Show all cards"
              : "Repeat difficult cards"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleShuffle}
          >
            <Shuffle className="h-3.5 w-3.5" />
            Shuffle
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setFormFront("");
              setFormBack("");
              setFormExplanation("");
              setFormTopic("");
              setFormDifficulty("medium");
              setIsAddOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            Add card
          </Button>
        </div>
      </div>

      <GenerationFailureNotice
        workspaceId={workspaceId}
        generatedContentId={set.generatedContentId}
        status={set.status}
        title="Flashcard generation failed"
      />

      {set.status === "generating" ? (
        <Card>
          <CardContent className="py-16 text-center text-sm text-ink-muted">
            Generating source-grounded flashcards in the background... This view
            updates automatically.
          </CardContent>
        </Card>
      ) : !activeCard ? (
        <Card>
          <CardContent className="py-14 text-center text-sm text-ink-muted">
            {filterMode === "difficult"
              ? "No cards currently marked as difficult. Switch back to all cards."
              : "No flashcards in this set yet. Click Add card to create one manually."}
          </CardContent>
        </Card>
      ) : (
        <div className="mx-auto max-w-2xl space-y-5">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span className="font-mono">
              Card {safeIndex + 1} of {visibleCards.length}
            </span>
            <div className="flex items-center gap-2">
              <Badge tone="neutral">{activeCard.cardType}</Badge>
              <Badge tone="neutral">{activeCard.difficulty}</Badge>
              {activeCard.sourceDocumentId && activeCard.sourcePage ? (
                <Link
                  href={`/workspaces/${workspaceId}/documents/${activeCard.sourceDocumentId}?page=${activeCard.sourcePage}`}
                  className="rounded bg-accent-soft px-2 py-0.5 font-mono text-xs text-accent hover:underline"
                >
                  Source p.{activeCard.sourcePage}
                </Link>
              ) : null}
            </div>
          </div>

          <motion.div
            key={`${activeCard.id}-${flipped ? "back" : "front"}`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18 }}
          >
            <Card className="min-h-72">
              <CardContent className="flex min-h-72 flex-col justify-between p-8">
                <div>
                  <p className="font-mono text-xs uppercase tracking-wider text-ink-muted">
                    {flipped ? "Answer & Explanation" : `Question · ${activeCard.topic}`}
                  </p>
                  <p className="mt-4 font-serif text-2xl leading-snug text-ink">
                    {flipped ? activeCard.back : activeCard.front}
                  </p>
                  {flipped && activeCard.explanation ? (
                    <div className="mt-5 rounded-lg border border-border-editorial bg-canvas p-4 text-sm leading-relaxed text-ink-muted">
                      {activeCard.explanation}
                    </div>
                  ) : null}
                </div>

                <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-border-editorial pt-4">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setFlipped((f) => !f)}
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    {flipped ? "Show question" : "Reveal answer"}
                  </Button>

                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Edit card"
                      onClick={() => {
                        setEditingCard(activeCard);
                        setFormFront(activeCard.front);
                        setFormBack(activeCard.back);
                        setFormExplanation(activeCard.explanation);
                        setFormTopic(activeCard.topic);
                        setFormDifficulty(activeCard.difficulty);
                      }}
                    >
                      <Edit3 className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="Delete card"
                      onClick={() => deleteCardMutation.mutate(activeCard.id)}
                    >
                      <Trash2 className="h-4 w-4 text-danger" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          </motion.div>

          {/* SM-2 Confidence Scheduling */}
          <div className="rounded-xl border border-border-editorial bg-surface p-4">
            <p className="mb-3 text-center text-xs font-medium text-ink-muted">
              Rate recall confidence (SM-2 Spaced Repetition)
            </p>
            <div className="grid grid-cols-4 gap-2">
              {(
                [
                  { id: "again", label: "Again (10m)" },
                  { id: "hard", label: "Hard" },
                  { id: "good", label: "Good" },
                  { id: "easy", label: "Easy" },
                ] as const
              ).map((btn) => (
                <Button
                  key={btn.id}
                  type="button"
                  variant={btn.id === "again" ? "danger" : "secondary"}
                  size="sm"
                  disabled={rateMutation.isPending}
                  onClick={() =>
                    rateMutation.mutate({
                      cardId: activeCard.id,
                      confidence: btn.id,
                    })
                  }
                >
                  {btn.label}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setFlipped(false);
                setActiveIndex((idx) =>
                  idx <= 0 ? visibleCards.length - 1 : idx - 1
                );
              }}
            >
              <ChevronLeft className="h-4 w-4" />
              Previous
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setFlipped(false);
                setActiveIndex((idx) => (idx + 1) % visibleCards.length);
              }}
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      <Modal
        open={isAddOpen || Boolean(editingCard)}
        onClose={() => {
          setIsAddOpen(false);
          setEditingCard(null);
        }}
        title={editingCard ? "Edit Flashcard" : "Add Flashcard"}
      >
        <div className="space-y-4">
          <div>
            <Label htmlFor="fc-front">Front (Question / Term)</Label>
            <Textarea
              id="fc-front"
              value={formFront}
              onChange={(e) => setFormFront(e.target.value)}
              className="mt-1.5"
            />
          </div>
          <div>
            <Label htmlFor="fc-back">Back (Answer)</Label>
            <Textarea
              id="fc-back"
              value={formBack}
              onChange={(e) => setFormBack(e.target.value)}
              className="mt-1.5"
            />
          </div>
          <div>
            <Label htmlFor="fc-exp">Explanation</Label>
            <Textarea
              id="fc-exp"
              value={formExplanation}
              onChange={(e) => setFormExplanation(e.target.value)}
              className="mt-1.5"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="fc-topic">Topic</Label>
              <Input
                id="fc-topic"
                value={formTopic}
                onChange={(e) => setFormTopic(e.target.value)}
                className="mt-1.5"
              />
            </div>
            <div>
              <Label htmlFor="fc-diff">Difficulty</Label>
              <select
                id="fc-diff"
                value={formDifficulty}
                onChange={(e) =>
                  setFormDifficulty(e.target.value as "easy" | "medium" | "hard")
                }
                className="mt-1.5 flex h-10 w-full rounded-lg border border-border-editorial bg-surface px-3 text-sm"
              >
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setIsAddOpen(false);
                setEditingCard(null);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!formFront.trim() || !formBack.trim()}
              onClick={() =>
                editingCard ? editMutation.mutate() : addMutation.mutate()
              }
            >
              {editingCard ? "Save card" : "Add card"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
