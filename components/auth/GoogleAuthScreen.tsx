"use client";

import React from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { AlertCircle, Compass as CompassIcon, ShieldCheck, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Chrome } from "@/components/ui/BrandIcons";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { MENTOR_SESSION_STORAGE_KEY } from "@/lib/ai/chatUtils";
import { getAuthRedirectUrl } from "@/lib/siteUrl";
import { createClient } from "@/lib/supabase/client";
import { getSafeNextPath } from "@/lib/validation/urls";

const COPYRIGHT_YEAR = 2026;

export interface GoogleAuthScreenProps {
  mode: "login" | "signup";
}

export function GoogleAuthScreen({ mode }: GoogleAuthScreenProps) {
  const [isLoading, setIsLoading] = React.useState(false);
  const [authError, setAuthError] = React.useState<string | null>(null);
  const [nextPath, setNextPath] = React.useState<string | null>(null);

  React.useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const urlError = params.get("error")?.trim();
      if (urlError) {
        setAuthError(urlError);
      }
      const safeNext = getSafeNextPath(params.get("next"));
      if (safeNext) {
        setNextPath(safeNext);
      }
    } catch {
      // ignore URL parsing errors
    }
  }, []);

  const handleGoogleAuth = async () => {
    setAuthError(null);
    setIsLoading(true);
    try {
      try {
        window.sessionStorage.removeItem(MENTOR_SESSION_STORAGE_KEY);
      } catch {
        // ignore storage errors
      }

      const callbackPath = nextPath
        ? `/auth/callback?next=${encodeURIComponent(nextPath)}`
        : "/auth/callback";

      const supabase = createClient();
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: getAuthRedirectUrl(callbackPath),
        },
      });

      if (error) {
        setAuthError(error.message);
        toast.error(error.message);
        setIsLoading(false);
      }
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : "Failed to start Google sign-in.";
      console.error("Google OAuth sign-in error:", err);
      setAuthError(message);
      toast.error(message);
      setIsLoading(false);
    }
  };

  const isSignup = mode === "signup";

  return (
    <div
      className="min-h-screen flex overflow-hidden relative transition-colors duration-300"
      style={{ backgroundColor: "var(--background)", color: "var(--foreground)" }}
    >
      <ThemeToggle size="sm" className="fixed top-4 right-4 z-50" />
      <div className="dark:hidden absolute top-[-10%] left-[-10%] w-[50%] h-[50%] bg-indigo-500/5 rounded-full blur-[100px] pointer-events-none" />
      <div className="dark:hidden absolute bottom-[-10%] right-[-10%] w-[50%] h-[50%] bg-purple-500/5 rounded-full blur-[100px] pointer-events-none" />

      <div
        className="hidden lg:flex lg:w-[45%] border-r flex-col justify-between p-12 relative overflow-hidden"
        style={{
          backgroundColor: "var(--surface-primary)",
          borderColor: "var(--border-subtle)",
        }}
      >
        <div className="absolute inset-0 grid-bg opacity-30 pointer-events-none" />
        <div className="dark:hidden absolute top-[20%] left-1/2 -translate-x-1/2 w-80 h-80 rounded-full bg-indigo-600/10 blur-[80px] pointer-events-none pulse-glow" />

        <Link href="/" className="flex items-center space-x-3 z-10">
          <div className="p-2 bg-indigo-500/10 rounded-xl text-indigo-400">
            <CompassIcon className="w-6 h-6 animate-pulse" />
          </div>
          <span
            className="text-xl font-bold tracking-wider"
            style={{ color: "var(--text-primary)" }}
          >
            ProjectPilot <span className="text-indigo-400">AI</span>
          </span>
        </Link>

        <motion.div
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8 }}
          className="z-10 border rounded-2xl p-6 glass-panel"
          style={{ borderColor: "var(--border-medium)" }}
        >
          <div className="flex items-center space-x-2 text-indigo-400 mb-4 font-mono text-xs uppercase tracking-wider">
            {isSignup ? (
              <Sparkles className="w-4 h-4 text-purple-400" />
            ) : (
              <ShieldCheck className="w-4 h-4 animate-bounce" />
            )}
            <span>{isSignup ? "Personalized Project Roadmap" : "Guided Career Readiness"}</span>
          </div>
          <h2 className="text-2xl font-bold text-gradient mb-2 leading-tight">
            {isSignup
              ? "Go From Resume to Job-Ready Portfolio."
              : "Stop Guessing. Build Projects That Actually Matter."}
          </h2>
          <p
            className="text-sm leading-relaxed mb-6"
            style={{ color: "var(--text-secondary)" }}
          >
            {isSignup
              ? "Upload your resume, pick your target role, and build 9 curated projects with clear milestones and a live Readiness Score."
              : "Follow a personalized 9-project roadmap tailored to your dream role, track milestones, and watch your Readiness Score climb."}
          </p>

          <div
            className="flex items-center justify-between text-xs font-semibold p-3 rounded-xl border"
            style={{
              color: "var(--text-secondary)",
              backgroundColor: "var(--hover-bg)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <span>{isSignup ? "GitHub optional" : "Career readiness matched"}</span>
            <span className="text-indigo-300">
              {isSignup ? "Free for students" : "Works with or without GitHub"}
            </span>
          </div>
        </motion.div>

        <div
          className="text-xs font-mono z-10 flex justify-between"
          style={{ color: "var(--text-muted)" }}
        >
          <span>SECURE IDENTITY GATEWAY</span>
          <span>&copy; {COPYRIGHT_YEAR}</span>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center p-6 md:p-12 relative z-10">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.5 }}
          className="w-full max-w-md"
        >
          <div className="flex lg:hidden justify-center items-center space-x-3 mb-8">
            <div className="p-2 bg-indigo-500/10 rounded-xl text-indigo-400">
              <CompassIcon className="w-5 h-5" />
            </div>
            <span
              className="text-lg font-bold tracking-wider"
              style={{ color: "var(--text-primary)" }}
            >
              ProjectPilot AI
            </span>
          </div>

          <Card className="p-2 md:p-4">
            <CardHeader className="text-center pb-6">
              <CardTitle className="text-2xl font-extrabold">
                {isSignup ? "Get started with ProjectPilot AI" : "Welcome back"}
              </CardTitle>
              <CardDescription>
                {isSignup
                  ? "Use your Google account to start your personalized roadmap"
                  : "Sign in with Google to continue your roadmap"}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {authError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-200"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                  <span>{authError}</span>
                </div>
              )}

              <Button
                type="button"
                variant="premium"
                className="w-full h-12 text-sm font-semibold"
                isLoading={isLoading}
                disabled={isLoading}
                leftIcon={<Chrome className="w-4 h-4" />}
                onClick={handleGoogleAuth}
              >
                {isLoading ? "Connecting to Google..." : "Continue with Google"}
              </Button>

              <p
                className="text-center pt-2 text-[11px] leading-relaxed"
                style={{ color: "var(--text-muted)" }}
              >
                By continuing, I agree to the{" "}
                <Link href="/terms" className="text-indigo-400 hover:underline">
                  Terms of Service
                </Link>{" "}
                and{" "}
                <Link href="/privacy" className="text-indigo-400 hover:underline">
                  Privacy Policy
                </Link>
                .
              </p>
            </CardContent>
          </Card>
        </motion.div>
      </div>
    </div>
  );
}
