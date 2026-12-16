import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  FileText,
  Film,
  Headphones,
  Layers,
  Mic,
  PenTool,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { getOptionalSession } from "@/lib/api-handler";
import { Badge } from "@/components/ui/badge";

const WORKFLOW_STEPS = [
  {
    step: "01",
    title: "Upload your real course PDFs",
    description:
      "Drop lecture slides, journal articles, or scanned chapters. Every page is extracted, previewed, and chunked with exact page boundaries.",
  },
  {
    step: "02",
    title: "Build a shared knowledge index",
    description:
      "Your materials are analyzed once into topics, definitions, and searchable excerpts—never re-parsed blindly or fabricated.",
  },
  {
    step: "03",
    title: "Switch modes without losing citations",
    description:
      "Move seamlessly from active recall practice to spaced-repetition decks, audio lessons, visual storyboards, or handwritten folio planning.",
  },
];

export default async function LandingPage() {
  const session = await getOptionalSession();

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Sticky editorial navigation */}
      <header className="sticky top-0 z-40 border-b border-border-editorial/85 bg-canvas/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-white shadow-xs">
              <BookOpen className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <span className="font-serif text-xl font-semibold tracking-tight text-ink">
              HelpMyTask
            </span>
          </Link>

          <nav
            aria-label="Landing navigation"
            className="hidden items-center gap-6 text-sm font-medium text-ink-muted md:flex"
          >
            <a href="#workflow" className="transition-colors hover:text-ink">
              How it works
            </a>
            <a href="#modes" className="transition-colors hover:text-ink">
              Study modes
            </a>
            <a href="#principles" className="transition-colors hover:text-ink">
              Academic integrity
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            {session ? (
              <Link
                href="/dashboard"
                className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-accent-hover"
              >
                Open Workspaces
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link
                  href="/sign-in"
                  className="inline-flex min-h-10 items-center rounded-xl px-3.5 py-2 text-sm font-semibold text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
                >
                  Sign in
                </Link>
                <Link
                  href="/sign-up"
                  className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-accent-hover"
                >
                  Create account
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        {/* Asymmetric Editorial Hero */}
        <section className="bg-editorial-dots relative overflow-hidden border-b border-border-editorial">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-[1.08fr_0.92fr] lg:gap-14 lg:px-8 lg:py-24">
            <div>
              <Badge tone="terracotta">
                Indonesian &amp; English Academic Atelier
              </Badge>
              <h1 className="heading-display mt-5 font-serif font-semibold text-ink">
                One source of knowledge.{" "}
                <span className="text-accent italic">Multiple ways</span> to
                master it.
              </h1>
              <p className="mt-6 max-w-xl text-base leading-relaxed text-ink-muted sm:text-lg">
                HelpMyTask turns uploaded native and scanned PDFs into a calm,
                page-cited study desk—connecting visual learning, podcasts,
                flashcards, spoken active recall, and handwritten double-folio
                assignment planning.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3.5">
                <Link
                  href={session ? "/dashboard" : "/sign-up"}
                  className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-accent px-6 py-3 text-base font-semibold text-white shadow-[0_2px_4px_rgba(17,47,36,0.22),0_8px_20px_-6px_rgba(22,68,52,0.4)] transition-all hover:bg-accent-hover"
                >
                  {session ? "Go to Study Desk" : "Start your workspace"}
                  <ArrowRight className="h-4.5 w-4.5" aria-hidden="true" />
                </Link>
                <Link
                  href={session ? "/settings" : "/sign-in"}
                  className="inline-flex min-h-12 items-center rounded-xl border border-border-editorial bg-surface px-5 py-3 text-base font-semibold text-ink shadow-xs transition-colors hover:border-ink/25 hover:bg-subtle/60"
                >
                  {session ? "Account & Usage" : "Sign in"}
                </Link>
              </div>

              <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-2.5 text-xs font-medium text-ink-muted">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2
                    className="h-4 w-4 text-accent"
                    aria-hidden="true"
                  />
                  Exact page-number citations
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2
                    className="h-4 w-4 text-accent"
                    aria-hidden="true"
                  />
                  Native &amp; scanned PDF support
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2
                    className="h-4 w-4 text-accent"
                    aria-hidden="true"
                  />
                  Private user-isolated storage
                </span>
              </div>
            </div>

            {/* Tactile Workspace Desk Preview Plate (architectural UI illustration, no fake stats) */}
            <div
              aria-label="HelpMyTask workspace interface preview"
              className="relative"
            >
              <div className="rounded-3xl border border-border-editorial bg-surface p-5 shadow-editorial-lg sm:p-6">
                {/* Preview window header */}
                <div className="flex items-center justify-between border-b border-border-editorial pb-3.5">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-terracotta/70" />
                    <span className="h-2.5 w-2.5 rounded-full bg-border-editorial" />
                    <span className="h-2.5 w-2.5 rounded-full bg-accent/60" />
                    <span className="ml-2 font-mono text-[11px] text-ink-muted">
                      Workspace · Interface Preview
                    </span>
                  </div>
                  <Badge tone="accent">5 Modes Linked</Badge>
                </div>

                {/* Source PDF excerpt block */}
                <div className="mt-4 rounded-2xl border border-border-editorial bg-canvas p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                      <FileText
                        className="h-3.5 w-3.5 text-accent"
                        aria-hidden="true"
                      />
                      Shared Source Context
                    </span>
                    <span className="rounded-md bg-accent-soft px-2 py-0.5 font-mono text-[11px] font-medium text-accent">
                      Cited by Page #
                    </span>
                  </div>
                  <p className="mt-2.5 font-serif text-sm leading-relaxed text-ink">
                    &ldquo;Every extracted paragraph keeps its source document
                    ID and exact page boundary so flashcards, spoken recall
                    feedback, and academic drafts stay verifiable.&rdquo;
                  </p>
                </div>

                {/* Two mini mode plates side by side */}
                <div className="mt-3.5 grid gap-3 sm:grid-cols-2">
                  {/* Active Recall plate */}
                  <div className="rounded-2xl bg-forest-deep p-4 text-[#FAF8F3]">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#A9D5BE]">
                        <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                        Active Recall
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#FAF8F3]/12 px-2 py-0.5 font-mono text-[10px] text-[#FAF8F3]">
                        <Clock className="h-2.5 w-2.5" aria-hidden="true" />
                        Timed
                      </span>
                    </div>
                    <p className="mt-2.5 text-xs leading-relaxed text-[#D8DFDA]">
                      Read under countdown, explain aloud with explicit mic
                      consent, and inspect 9-dimension feedback.
                    </p>
                  </div>

                  {/* Double-Folio plate */}
                  <div className="folio-ruled relative overflow-hidden rounded-2xl border border-border-editorial bg-[#FFFDF9] p-4 pl-6">
                    <span
                      aria-hidden="true"
                      className="absolute inset-y-0 left-4 w-px bg-terracotta/45"
                    />
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-terracotta">
                      <PenTool className="h-3.5 w-3.5" aria-hidden="true" />
                      Double Folio
                    </span>
                    <p className="mt-2 text-xs leading-relaxed text-ink-muted">
                      Configurable handwriting size, margins, ruled sheet
                      preview, and direct PDF export.
                    </p>
                  </div>
                </div>

                {/* Bottom mode pills */}
                <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-border-editorial pt-3.5">
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-subtle px-2.5 py-1 text-xs font-medium text-ink">
                    <Layers className="h-3.5 w-3.5 text-accent" />
                    SM-2 Flashcards
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-subtle px-2.5 py-1 text-xs font-medium text-ink">
                    <Headphones className="h-3.5 w-3.5 text-accent" />
                    AI Podcast
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-subtle px-2.5 py-1 text-xs font-medium text-ink">
                    <Film className="h-3.5 w-3.5 text-accent" />
                    Visual Learning
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* How it works — clean 3-step editorial band */}
        <section id="workflow" className="border-b border-border-editorial bg-surface py-16 lg:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="font-mono text-xs font-semibold tracking-widest text-terracotta uppercase">
                Unified Workflow
              </p>
              <h2 className="heading-section mt-2 font-serif font-semibold text-ink">
                Analyze your sources once. Study them five ways.
              </h2>
            </div>

            <div className="mt-10 grid gap-8 md:grid-cols-3">
              {WORKFLOW_STEPS.map((item) => (
                <div
                  key={item.step}
                  className="border-t-2 border-border-editorial pt-5"
                >
                  <span className="font-mono text-xs font-semibold text-accent">
                    {item.step}
                  </span>
                  <h3 className="mt-2 font-serif text-xl font-semibold text-ink">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Five Integrated Study Modes — Asymmetric Editorial Bento Grid */}
        <section id="modes" className="py-16 lg:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
              <div className="max-w-2xl">
                <p className="font-mono text-xs font-semibold tracking-widest text-accent uppercase">
                  Five Integrated Studios
                </p>
                <h2 className="heading-section mt-2 font-serif font-semibold text-ink">
                  Built as one coherent learning environment—not isolated chat
                  boxes.
                </h2>
              </div>
              <Link
                href={session ? "/dashboard" : "/sign-up"}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent hover:underline"
              >
                Explore inside a workspace
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>

            {/* Row 1: Two Flagship Studios */}
            <div className="mt-10 grid gap-6 lg:grid-cols-2">
              {/* Active Recall Featured Card */}
              <div className="bg-forest-dots flex flex-col justify-between rounded-3xl bg-forest-deep p-7 text-[#FAF8F3] shadow-editorial-lg sm:p-8">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#FAF8F3]/12 text-[#E0A98A] ring-1 ring-[#FAF8F3]/15">
                      <Mic className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span className="rounded-full border border-[#FAF8F3]/20 bg-[#FAF8F3]/10 px-3 py-1 font-mono text-[11px] text-[#A9D5BE]">
                      Core Differentiator
                    </span>
                  </div>
                  <h3 className="mt-6 font-serif text-2xl font-semibold sm:text-3xl">
                    Active Recall Split-Screen
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-[#D8DFDA] sm:text-base">
                    Read your selected PDF pages under a focused countdown,
                    lock the material automatically, explain concepts aloud
                    with explicit microphone consent, and receive a 9-dimension
                    evidence-based report pointing to exact page references.
                  </p>
                </div>
                <div className="mt-7 flex flex-wrap gap-2 font-mono text-[11px] text-[#E7ECE8]">
                  <span className="rounded-lg bg-[#FAF8F3]/10 px-2.5 py-1">
                    Reading Timer
                  </span>
                  <span className="rounded-lg bg-[#FAF8F3]/10 px-2.5 py-1">
                    Verbatim Transcript
                  </span>
                  <span className="rounded-lg bg-[#FAF8F3]/10 px-2.5 py-1">
                    Gap Analysis
                  </span>
                </div>
              </div>

              {/* Assignment Writer Double Folio Featured Card */}
              <div className="folio-ruled relative flex flex-col justify-between overflow-hidden rounded-3xl border border-border-editorial bg-[#FFFDF9] p-7 pl-9 shadow-editorial sm:p-8 sm:pl-11">
                <span
                  aria-hidden="true"
                  className="absolute inset-y-0 left-6 w-px bg-terracotta/45 sm:left-7"
                />
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-terracotta-soft text-terracotta">
                      <PenTool className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <Badge tone="terracotta">Double Folio &amp; A4</Badge>
                  </div>
                  <h3 className="mt-6 font-serif text-2xl font-semibold text-ink sm:text-3xl">
                    Assignment Writer — Double Folio
                  </h3>
                  <p className="mt-3 text-sm leading-relaxed text-ink-muted sm:text-base">
                    Plan structured academic drafts calibrated with
                    configurable handwriting size, line spacing, margins, and
                    density. Inspect a simulated ruled-folio preview and export
                    cleanly to PDF—without padding or invented citations.
                  </p>
                </div>
                <div className="mt-7 flex flex-wrap gap-2 font-mono text-[11px] text-ink-muted">
                  <span className="rounded-lg border border-border-editorial bg-surface px-2.5 py-1">
                    Page Estimator
                  </span>
                  <span className="rounded-lg border border-border-editorial bg-surface px-2.5 py-1">
                    Ruled Sheet Preview
                  </span>
                  <span className="rounded-lg border border-border-editorial bg-surface px-2.5 py-1">
                    PDF Export
                  </span>
                </div>
              </div>
            </div>

            {/* Row 2: Three Studio Cards */}
            <div className="mt-6 grid gap-6 md:grid-cols-3">
              <div className="rounded-3xl border border-border-editorial bg-surface p-6 shadow-editorial">
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-accent-soft text-accent">
                  <Layers className="h-5 w-5" aria-hidden="true" />
                </span>
                <h3 className="mt-5 font-serif text-xl font-semibold text-ink">
                  Flashcards &amp; Quizzes
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                  Spaced-repetition SM-2 decks plus multiple-choice, true/false,
                  short-answer, and essay practice—editable and tied directly to
                  page references.
                </p>
              </div>

              <div className="rounded-3xl border border-border-editorial bg-surface p-6 shadow-editorial">
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-accent-soft text-accent">
                  <Headphones className="h-5 w-5" aria-hidden="true" />
                </span>
                <h3 className="mt-5 font-serif text-xl font-semibold text-ink">
                  AI Podcast Studio
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                  Solo tutor briefings or two-host academic discussions saved
                  with editable scripts and regenerated audio so you stay in
                  control of every fact.
                </p>
              </div>

              <div className="rounded-3xl border border-border-editorial bg-surface p-6 shadow-editorial">
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-accent-soft text-accent">
                  <Film className="h-5 w-5" aria-hidden="true" />
                </span>
                <h3 className="mt-5 font-serif text-xl font-semibold text-ink">
                  AI Visual Learning
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                  Scene-by-scene educational storyboards, narration scripts,
                  subtitled video clips or clearly labeled narrated-slide
                  alternatives.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Principles / Trust Band */}
        <section
          id="principles"
          className="border-t border-border-editorial bg-subtle/55 py-16"
        >
          <div className="mx-auto grid max-w-6xl gap-8 px-4 sm:px-6 md:grid-cols-3 lg:px-8">
            <div className="flex items-start gap-3.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface text-accent shadow-xs ring-1 ring-border-editorial">
                <FileText className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h3 className="text-sm font-semibold text-ink">
                  Zero Fabricated Citations
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
                  Uploaded documents are treated strictly as untrusted source
                  data, with page references validated against real extracted
                  pages.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface text-accent shadow-xs ring-1 ring-border-editorial">
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h3 className="text-sm font-semibold text-ink">
                  Private Ownership Isolation
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
                  Every API route and background job enforces workspace
                  membership, signed expiring URLs, and configurable audio
                  retention.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface text-accent shadow-xs ring-1 ring-border-editorial">
                <Sparkles className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h3 className="text-sm font-semibold text-ink">
                  Local-Ready PostgreSQL Architecture
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
                  Runs out of the box locally with embedded PostgreSQL and
                  private storage, or scales cleanly to Neon PostgreSQL and
                  Cloudflare R2.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Bottom Editorial CTA */}
        <section className="py-16">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="bg-forest-dots flex flex-col items-start justify-between gap-6 rounded-3xl bg-forest-deep px-7 py-10 text-[#FAF8F3] shadow-editorial-lg sm:px-10 md:flex-row md:items-center">
              <div className="max-w-xl">
                <h2 className="font-serif text-3xl font-semibold tracking-tight">
                  Ready to organize your semester readings?
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[#D8DFDA] sm:text-base">
                  Create your account, open a workspace, and upload your first
                  PDF in under a minute.
                </p>
              </div>
              <Link
                href={session ? "/dashboard" : "/sign-up"}
                className="inline-flex min-h-12 shrink-0 items-center gap-2 rounded-xl bg-[#FAF8F3] px-6 py-3 text-sm font-semibold text-forest-deep shadow-xs transition-colors hover:bg-[#EFEAE0]"
              >
                {session ? "Open Dashboard" : "Create free account"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border-editorial bg-canvas py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-4 text-xs text-ink-muted sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-accent" aria-hidden="true" />
            <span className="font-medium text-ink">HelpMyTask</span>
            <span>· Source-grounded learning &amp; academic workspace.</span>
          </div>
          <p className="font-mono">Indonesian &amp; English · Private by Design</p>
        </div>
      </footer>
    </div>
  );
}
