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
  Eye,
  EyeOff,
  Layers,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { signUp } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

const signUpSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters")
    .max(80, "Full name must be 80 characters or fewer"),
  email: z.string().trim().email("Enter a valid email address"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password is too long"),
});

type SignUpValues = z.infer<typeof signUpSchema>;

export default function SignUpPage() {
  const router = useRouter();
  const [serverError, setServerError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignUpValues>({
    resolver: zodResolver(signUpSchema),
  });

  const onSubmit = async (values: SignUpValues) => {
    setServerError(null);
    try {
      const result = await signUp.email({
        name: values.name,
        email: values.email,
        password: values.password,
      });

      if (result.error) {
        setServerError(
          result.error.message ||
            "Unable to create account. Check if this email is already registered."
        );
        return;
      }

      router.push("/dashboard");
      router.refresh();
    } catch {
      setServerError(
        "Network error while creating your account. Please try again."
      );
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
            One Source · Five Ways to Learn
          </p>
          <h1 className="heading-display mt-4 max-w-lg font-serif font-semibold text-[#FAF8F3]">
            Build a calmer, sharper academic study desk.
          </h1>
          <p className="mt-5 max-w-md text-base leading-relaxed text-[#D8DFDA]">
            Upload your lecture slides and textbooks once. Turn them into
            page-cited flashcards, verbal recall practice, narrated lessons, and
            double-folio drafts.
          </p>

          <div className="mt-10 grid gap-4">
            <div className="rounded-2xl border border-[#F7F4EE]/12 bg-[#F7F4EE]/6 p-4">
              <div className="flex items-center gap-2.5 text-sm font-semibold text-[#FAF8F3]">
                <Layers className="h-4 w-4 text-[#E0A98A]" aria-hidden="true" />
                <span>Organized by Course or Exam</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#CBD6CF]">
                Combine multiple PDFs inside one workspace so every answer stays
                grounded in your real readings.
              </p>
            </div>
            <div className="rounded-2xl border border-[#F7F4EE]/12 bg-[#F7F4EE]/6 p-4">
              <div className="flex items-center gap-2.5 text-sm font-semibold text-[#FAF8F3]">
                <Sparkles
                  className="h-4 w-4 text-[#E0A98A]"
                  aria-hidden="true"
                />
                <span>Bahasa Indonesia &amp; English Ready</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#CBD6CF]">
                Designed for university courses, double-folio handwritten tasks,
                and bilingual research materials.
              </p>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-3 text-xs text-[#C9D3CD]">
          <ShieldCheck
            className="h-4.5 w-4.5 shrink-0 text-[#A9D5BE]"
            aria-hidden="true"
          />
          <span>
            Strict user ownership isolation · Private storage · No fabricated
            citations
          </span>
        </div>
      </div>

      {/* Right signup form column */}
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
                Get started
              </p>
              <h2 className="mt-2 font-serif text-3xl font-semibold tracking-tight text-ink">
                Create your account
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                Set up your study workspace in seconds—ready immediately.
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
                <Label htmlFor="signup-name">Full name</Label>
                <Input
                  id="signup-name"
                  type="text"
                  autoComplete="name"
                  enterKeyHint="next"
                  placeholder="Alya Pratama"
                  aria-invalid={Boolean(errors.name)}
                  aria-describedby={
                    errors.name ? "signup-name-error" : undefined
                  }
                  className="mt-2 min-h-12"
                  {...register("name")}
                />
                {errors.name ? (
                  <p
                    id="signup-name-error"
                    className="mt-1.5 text-xs font-medium text-danger"
                  >
                    {errors.name.message}
                  </p>
                ) : null}
              </div>

              <div>
                <Label htmlFor="signup-email">Email address</Label>
                <Input
                  id="signup-email"
                  type="email"
                  inputMode="email"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="next"
                  placeholder="student@university.ac.id"
                  aria-invalid={Boolean(errors.email)}
                  aria-describedby={
                    errors.email ? "signup-email-error" : undefined
                  }
                  className="mt-2 min-h-12"
                  {...register("email")}
                />
                {errors.email ? (
                  <p
                    id="signup-email-error"
                    className="mt-1.5 text-xs font-medium text-danger"
                  >
                    {errors.email.message}
                  </p>
                ) : null}
              </div>

              <div>
                <Label htmlFor="signup-password">Password</Label>
                <div className="relative mt-2">
                  <Input
                    id="signup-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    enterKeyHint="done"
                    placeholder="Minimum 8 characters"
                    aria-invalid={Boolean(errors.password)}
                    aria-describedby={
                      errors.password
                        ? "signup-password-error"
                        : "signup-password-hint"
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
                    id="signup-password-error"
                    className="mt-1.5 text-xs font-medium text-danger"
                  >
                    {errors.password.message}
                  </p>
                ) : (
                  <p
                    id="signup-password-hint"
                    className="mt-1.5 text-xs text-ink-muted"
                  >
                    Use at least 8 characters. Passwords are securely salted and
                    hashed.
                  </p>
                )}
              </div>

              <Button
                type="submit"
                size="lg"
                className="mt-2 w-full"
                disabled={isSubmitting}
              >
                {isSubmitting ? "Creating account..." : "Create account"}
                {!isSubmitting ? (
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                ) : null}
              </Button>
            </form>

            <div className="mt-7 border-t border-border-editorial pt-5 text-center text-sm text-ink-muted">
              Already have an account?{" "}
              <Link
                href="/sign-in"
                className="font-semibold text-accent underline-offset-4 hover:underline"
              >
                Sign in
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
