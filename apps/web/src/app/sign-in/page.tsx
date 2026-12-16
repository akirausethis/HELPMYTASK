"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  Mic,
  PenTool,
} from "lucide-react";
import { signIn } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

const signInSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

type SignInValues = z.infer<typeof signInSchema>;

export default function SignInPage() {
  const router = useRouter();
  const [serverError, setServerError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignInValues>({
    resolver: zodResolver(signInSchema),
  });

  const onSubmit = async (values: SignInValues) => {
    setServerError(null);
    try {
      const result = await signIn.email({
        email: values.email,
        password: values.password,
      });

      if (result.error) {
        setServerError(
          result.error.message || "Invalid email or password. Please try again."
        );
        return;
      }

      router.push("/dashboard");
      router.refresh();
    } catch {
      setServerError("Network error while signing in. Please try again.");
    }
  };

  return (
    <div className="grid min-h-screen bg-canvas lg:grid-cols-[1.06fr_1fr]">
      {/* Editorial left brand column */}
      <div className="bg-forest-dots relative hidden flex-col justify-between overflow-hidden bg-forest-deep p-12 text-[#F7F4EE] lg:flex xl:p-16">
        <div className="relative z-10">
          <Link href="/" className="inline-flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F7F4EE]/12 text-[#F7F4EE] ring-1 ring-[#F7F4EE]/20">
              <BookOpen className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="font-serif text-2xl font-semibold tracking-tight">
              HelpMyTask
            </span>
          </Link>

          <p className="mt-14 font-mono text-xs tracking-widest text-[#E0A98A] uppercase">
            Source-Grounded Study Workspace
          </p>
          <h1 className="heading-display mt-4 max-w-lg font-serif font-semibold text-[#FAF8F3]">
            Return to your study desk with every citation intact.
          </h1>
          <p className="mt-5 max-w-md text-base leading-relaxed text-[#D8DFDA]">
            Pick up right where you left off across uploaded PDFs, spaced
            repetition decks, active recall sessions, and double-folio drafts.
          </p>

          <ul className="mt-10 space-y-4 text-sm text-[#E7ECE8]">
            <li className="flex items-start gap-3">
              <FileText
                className="mt-0.5 h-4.5 w-4.5 shrink-0 text-[#E0A98A]"
                aria-hidden="true"
              />
              <span>
                Multi-PDF library with page-referenced search and preview
                rendering.
              </span>
            </li>
            <li className="flex items-start gap-3">
              <Mic
                className="mt-0.5 h-4.5 w-4.5 shrink-0 text-[#E0A98A]"
                aria-hidden="true"
              />
              <span>
                Split-screen Active Recall timer and evidence-based evaluation.
              </span>
            </li>
            <li className="flex items-start gap-3">
              <PenTool
                className="mt-0.5 h-4.5 w-4.5 shrink-0 text-[#E0A98A]"
                aria-hidden="true"
              />
              <span>
                Double-folio handwritten page estimator and structured PDF
                export.
              </span>
            </li>
          </ul>
        </div>

        <div className="relative z-10 rounded-2xl border border-[#F7F4EE]/15 bg-[#0C241B]/75 p-5">
          <div className="flex items-center gap-2 text-xs font-medium text-[#A9D5BE]">
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>Private &amp; Persistent Workspace</span>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[#C9D3CD]">
            Your study documents and recordings stay private to your account.
            Works seamlessly with local PostgreSQL out of the box or Neon in
            production.
          </p>
        </div>
      </div>

      {/* Right form column */}
      <div className="bg-editorial-dots flex flex-col justify-center px-5 py-10 sm:px-10 lg:px-14">
        <div className="mx-auto w-full max-w-md">
          <Link
            href="/"
            className="mb-8 inline-flex items-center gap-2.5 text-ink lg:hidden"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-white">
              <BookOpen className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <span className="font-serif text-2xl font-semibold tracking-tight">
              HelpMyTask
            </span>
          </Link>

          <div className="rounded-3xl border border-border-editorial bg-surface p-7 shadow-editorial-lg sm:p-9">
            <div>
              <p className="font-mono text-xs font-medium tracking-wider text-accent uppercase">
                Welcome back
              </p>
              <h2 className="mt-2 font-serif text-3xl font-semibold tracking-tight text-ink">
                Sign in to your account
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                Enter your credentials to open your learning workspaces.
              </p>
            </div>

            <form
              onSubmit={handleSubmit(onSubmit)}
              className="mt-7 space-y-5"
              noValidate
            >
              {serverError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-danger"
                >
                  {serverError}
                </div>
              ) : null}

              <div>
                <Label htmlFor="signin-email">Email address</Label>
                <Input
                  id="signin-email"
                  type="email"
                  inputMode="email"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="next"
                  placeholder="student@university.ac.id"
                  aria-invalid={Boolean(errors.email)}
                  aria-describedby={
                    errors.email ? "signin-email-error" : undefined
                  }
                  className="mt-2 min-h-12"
                  {...register("email")}
                />
                {errors.email ? (
                  <p
                    id="signin-email-error"
                    className="mt-1.5 text-xs font-medium text-danger"
                  >
                    {errors.email.message}
                  </p>
                ) : null}
              </div>

              <div>
                <Label htmlFor="signin-password">Password</Label>
                <div className="relative mt-2">
                  <Input
                    id="signin-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    enterKeyHint="done"
                    placeholder="Enter your password"
                    aria-invalid={Boolean(errors.password)}
                    aria-describedby={
                      errors.password ? "signin-password-error" : undefined
                    }
                    className="min-h-12 pr-12"
                    {...register("password")}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    className="absolute top-1/2 right-2 inline-flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                {errors.password ? (
                  <p
                    id="signin-password-error"
                    className="mt-1.5 text-xs font-medium text-danger"
                  >
                    {errors.password.message}
                  </p>
                ) : null}
              </div>

              <Button
                type="submit"
                size="lg"
                className="mt-2 w-full"
                disabled={isSubmitting}
              >
                {isSubmitting ? "Signing in..." : "Sign in"}
                {!isSubmitting ? (
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                ) : null}
              </Button>
            </form>

            <div className="mt-7 border-t border-border-editorial pt-5 text-center text-sm text-ink-muted">
              New to HelpMyTask?{" "}
              <Link
                href="/sign-up"
                className="font-semibold text-accent underline-offset-4 hover:underline"
              >
                Create a free account
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
