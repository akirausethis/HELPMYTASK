"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BookOpen,
  ChevronRight,
  Clock,
  FileUp,
  Film,
  FolderKanban,
  Headphones,
  LayoutGrid,
  LogOut,
  Menu,
  Mic,
  PenTool,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { signOut } from "@/lib/auth-client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

interface AppShellProps {
  user: {
    name: string;
    email: string;
  };
  children: ReactNode;
}

const PRIMARY_NAV = [
  { href: "/dashboard", label: "Workspaces", icon: FolderKanban },
  { href: "/settings", label: "Settings & Usage", icon: Settings },
];

function extractActiveWorkspaceId(pathname: string): string | null {
  const match = pathname.match(/^\/workspaces\/([^/]+)/);
  return match?.[1] ?? null;
}

function getUserInitials(name: string, email: string): string {
  const source = name.trim() || email.trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function getSectionLabel(pathname: string): string {
  if (pathname === "/dashboard") return "Study Desk";
  if (pathname === "/settings") return "Settings & Usage";
  if (pathname.includes("/upload")) return "Upload PDFs";
  if (pathname.includes("/documents/")) return "Document Viewer";
  if (pathname.includes("/generate")) return "Flashcards & Quizzes";
  if (pathname.includes("/flashcards/")) return "Flashcard Deck";
  if (pathname.includes("/quizzes/")) return "Quiz Practice";
  if (pathname.includes("/active-recall")) return "Active Recall";
  if (pathname.includes("/assignments")) return "Assignment Writer";
  if (pathname.includes("/podcasts")) return "AI Podcast Studio";
  if (pathname.includes("/visual-learning")) return "AI Visual Learning";
  if (pathname.includes("/history")) return "Job History";
  if (pathname.startsWith("/workspaces/")) return "Workspace Overview";
  return "HelpMyTask";
}

export function AppShell({ user, children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const activeWorkspaceId = extractActiveWorkspaceId(pathname);
  const initials = getUserInitials(user.name, user.email);
  const sectionLabel = getSectionLabel(pathname);

  const workspaceNav = activeWorkspaceId
    ? [
        {
          href: `/workspaces/${activeWorkspaceId}`,
          label: "Overview",
          icon: LayoutGrid,
          exact: true,
        },
        {
          href: `/workspaces/${activeWorkspaceId}/upload`,
          label: "Upload PDFs",
          icon: FileUp,
          exact: false,
        },
        {
          href: `/workspaces/${activeWorkspaceId}/generate`,
          label: "Flashcards & Quizzes",
          icon: Sparkles,
          exact: false,
        },
        {
          href: `/workspaces/${activeWorkspaceId}/active-recall`,
          label: "Active Recall",
          icon: Mic,
          exact: false,
        },
        {
          href: `/workspaces/${activeWorkspaceId}/assignments`,
          label: "Assignment Writer",
          icon: PenTool,
          exact: false,
        },
        {
          href: `/workspaces/${activeWorkspaceId}/podcasts`,
          label: "AI Podcast",
          icon: Headphones,
          exact: false,
        },
        {
          href: `/workspaces/${activeWorkspaceId}/visual-learning`,
          label: "AI Visual Learning",
          icon: Film,
          exact: false,
        },
        {
          href: `/workspaces/${activeWorkspaceId}/history`,
          label: "Job History",
          icon: Clock,
          exact: false,
        },
      ]
    : [];

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
      router.push("/sign-in");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  };

  const renderSidebarBody = (onNavigate?: () => void) => (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center justify-between border-b border-border-editorial/80 px-5">
        <Link
          href="/dashboard"
          onClick={onNavigate}
          className="flex items-center gap-2.5 text-ink focus-visible:outline-2 focus-visible:outline-accent"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-white shadow-xs">
            <BookOpen className="h-4.5 w-4.5" aria-hidden="true" />
          </span>
          <div className="leading-none">
            <span className="font-serif text-xl font-semibold tracking-tight text-ink">
              HelpMyTask
            </span>
            <p className="mt-0.5 font-mono text-[10px] tracking-wide text-ink-muted uppercase">
              Study Atelier
            </p>
          </div>
        </Link>

        {onNavigate ? (
          <button
            type="button"
            onClick={onNavigate}
            aria-label="Close navigation menu"
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-ink-muted hover:bg-subtle hover:text-ink lg:hidden"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto px-3.5 py-5">
        <div>
          <p className="px-2.5 font-mono text-[10px] font-semibold tracking-widest text-ink-muted/80 uppercase">
            Navigation
          </p>
          <nav aria-label="Primary" className="mt-2 space-y-1">
            {PRIMARY_NAV.map((item) => {
              const Icon = item.icon;
              const active =
                pathname === item.href ||
                (item.href === "/dashboard" &&
                  pathname.startsWith("/workspaces") &&
                  !activeWorkspaceId);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  className={cn(
                    "flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors",
                    active
                      ? "bg-surface text-accent shadow-[0_1px_2px_rgba(23,22,20,0.06)] ring-1 ring-border-editorial"
                      : "text-ink-muted hover:bg-surface/65 hover:text-ink"
                  )}
                >
                  <Icon
                    className={cn(
                      "h-4 w-4 shrink-0",
                      active ? "text-accent" : "text-ink-muted"
                    )}
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        {workspaceNav.length > 0 ? (
          <div>
            <p className="px-2.5 font-mono text-[10px] font-semibold tracking-widest text-ink-muted/80 uppercase">
              Active Workspace
            </p>
            <nav aria-label="Workspace modules" className="mt-2 space-y-1">
              {workspaceNav.map((item) => {
                const Icon = item.icon;
                const active = item.exact
                  ? pathname === item.href
                  : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={onNavigate}
                    className={cn(
                      "flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors",
                      active
                        ? "bg-accent text-white shadow-xs"
                        : "text-ink-muted hover:bg-surface/70 hover:text-ink"
                    )}
                  >
                    <Icon
                      className={cn(
                        "h-4 w-4 shrink-0",
                        active ? "text-white" : "text-ink-muted"
                      )}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>
        ) : null}
      </div>

      <div className="border-t border-border-editorial/80 p-3.5">
        <div className="rounded-xl border border-border-editorial/80 bg-surface/85 p-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-forest-deep font-mono text-xs font-semibold text-white">
              {initials}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-ink">
                {user.name}
              </p>
              <p className="truncate text-xs text-ink-muted">{user.email}</p>
            </div>
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleSignOut}
            disabled={signingOut}
            className="mt-3 w-full justify-center"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            {signingOut ? "Signing out..." : "Sign out"}
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-xl focus:bg-accent focus:px-4 py-2 text-sm font-semibold text-white shadow-lg"
      >
        Skip to main content
      </a>

      <div className="flex min-h-screen">
        {/* Desktop persistent editorial sidebar */}
        <aside className="sticky top-0 hidden h-screen w-64 shrink-0 border-r border-border-editorial bg-sidebar lg:block">
          {renderSidebarBody()}
        </aside>

        {/* Mobile slide-over drawer */}
        {mobileMenuOpen ? (
          <div className="fixed inset-0 z-50 lg:hidden">
            <div
              className="fixed inset-0 bg-ink/45 backdrop-blur-[2px]"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <aside className="fixed inset-y-0 left-0 z-10 w-72 max-w-[85vw] border-r border-border-editorial bg-sidebar shadow-editorial-lg">
              {renderSidebarBody(() => setMobileMenuOpen(false))}
            </aside>
          </div>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-border-editorial/85 bg-canvas/92 px-4 backdrop-blur-sm sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-border-editorial bg-surface text-ink shadow-xs hover:bg-subtle lg:hidden"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
              </button>

              <nav
                aria-label="Breadcrumb"
                className="flex min-w-0 items-center gap-1.5 text-sm"
              >
                <Link
                  href="/dashboard"
                  className="text-ink-muted transition-colors hover:text-ink"
                >
                  Workspaces
                </Link>
                {sectionLabel !== "Study Desk" ? (
                  <>
                    <ChevronRight
                      className="h-3.5 w-3.5 shrink-0 text-ink-muted/60"
                      aria-hidden="true"
                    />
                    <span className="truncate font-medium text-ink">
                      {sectionLabel}
                    </span>
                  </>
                ) : null}
              </nav>
            </div>

            <div className="flex items-center gap-2.5">
              {activeWorkspaceId ? (
                <Link
                  href={`/workspaces/${activeWorkspaceId}/upload`}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-accent-hover"
                >
                  <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Upload PDF</span>
                </Link>
              ) : null}
              <Link
                href="/settings"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-border-editorial bg-surface text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
                aria-label="Settings and usage"
                title="Settings & Usage"
              >
                <Settings className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </header>

          <main
            id="main-content"
            className="mx-auto w-full max-w-6xl flex-1 px-4 py-7 sm:px-6 lg:px-10 lg:py-9"
          >
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
