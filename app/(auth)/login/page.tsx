"use client";

import { Chrome, Github } from "@/components/ui/BrandIcons";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { loginSchema, type LoginFormValues } from "@/lib/auth/schemas";
import {
  checkClientAuthRateLimit,
  parseAuthRateLimitError,
  recordClientAuthFailure,
} from "@/lib/auth/rateLimitUi";
import { RateLimitNotice, useRateLimitCountdown } from "@/components/auth/RateLimitNotice";
import { MENTOR_SESSION_STORAGE_KEY } from "@/lib/ai/chatUtils";
import { FEATURE_FLAGS } from "@/lib/featureFlags";
import { createClient } from "@/lib/supabase/client";
import { zodResolver } from "@hookform/resolvers/zod";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Compass as CompassIcon,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import React from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

const COPYRIGHT_YEAR = 2026;

export default function LoginPage() {
  const router = useRouter();
  const [isLoading, setIsLoading] = React.useState(false);
  const [isHydrated, setIsHydrated] = React.useState(false);
  const [oauthLoading, setOauthLoading] = React.useState<"google" | "github" | null>(null);
  const [showPassword, setShowPassword] = React.useState(false);
  const { retryAfterSeconds, isBlocked, applyFeedback, clearRateLimit } =
    useRateLimitCountdown();

  React.useEffect(() => {
    setIsHydrated(true);
  }, []);

  const clearMentorBrowserSession = () => {
    try {
      window.sessionStorage.removeItem(MENTOR_SESSION_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  };

  const handleOAuthSignIn = async (provider: "google" | "github") => {
    setOauthLoading(provider);
    try {
      clearMentorBrowserSession();
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: `${window.location.origin}/auth/callback`,
        },
      });
      if (error) {
        toast.error(error.message);
        setOauthLoading(null);
      }
    } catch (err) {
      console.error(`${provider} Sign In Error:`, err);
      toast.error(`Failed to start ${provider} sign in.`);
      setOauthLoading(null);
    }
  };

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: "",
      password: "",
    },
  });

  const onSubmit = async (data: LoginFormValues) => {
    if (isBlocked) return;
    setIsLoading(true);
    try {
      const precheckBlocked = await checkClientAuthRateLimit("login", data.email, "check");
      if (precheckBlocked && applyFeedback(precheckBlocked)) {
        toast.error(precheckBlocked.message);
        return;
      }

      const supabase = createClient();
      const { error } = await supabase.auth.signInWithPassword({
        email: data.email,
        password: data.password,
      });

      if (error) {
        const rateLimit = parseAuthRateLimitError({
          status: (error as { status?: number }).status,
          code: (error as { code?: string }).code,
          message: error.message,
        });
        if (applyFeedback(rateLimit)) {
          toast.error(rateLimit.message);
          return;
        }
        const failureLockout = await recordClientAuthFailure("login", data.email);
        if (failureLockout && applyFeedback(failureLockout)) {
          toast.error(failureLockout.message);
          return;
        }
        toast.error(error.message);
        return;
      }

      clearRateLimit();
      clearMentorBrowserSession();
      router.replace("/auth-callback");
    } catch (err) {
      console.error("Sign-in error:", err);
      toast.error("Invalid email or password.");
    } finally {
      setIsLoading(false);
    }
  };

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
        style={{ backgroundColor: "var(--surface-primary)", borderColor: "var(--border-subtle)" }}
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
            <ShieldCheck className="w-4 h-4 animate-bounce" />
            <span>Guided Career Readiness</span>
          </div>
          <h2 className="text-2xl font-bold text-gradient mb-2 leading-tight">
            Stop Guessing. Build Projects That Actually Matter.
          </h2>
          <p
            className="text-sm leading-relaxed mb-6"
            style={{ color: "var(--text-secondary)" }}
          >
            Follow a personalized 9-project roadmap tailored to your dream role,
            track milestones, and watch your Readiness Score climb.
          </p>

          <div
            className="flex items-center justify-between text-xs font-semibold p-3 rounded-xl border"
            style={{
              color: "var(--text-secondary)",
              backgroundColor: "var(--hover-bg)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <span>Career readiness matched</span>
            <span className="text-indigo-300">Works with or without GitHub</span>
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
                Welcome back
              </CardTitle>
              <CardDescription>
                Sign in to continue your roadmap
              </CardDescription>
            </CardHeader>
            <CardContent>
              {(FEATURE_FLAGS.ENABLE_GITHUB_AUTH || FEATURE_FLAGS.ENABLE_GOOGLE_AUTH) && (
                <div
                  className={`grid ${
                    FEATURE_FLAGS.ENABLE_GITHUB_AUTH && FEATURE_FLAGS.ENABLE_GOOGLE_AUTH
                      ? 'grid-cols-2'
                      : 'grid-cols-1'
                  } gap-4 mb-6`}
                >
                  {FEATURE_FLAGS.ENABLE_GITHUB_AUTH && (
                    <Button
                      type="button"
                      variant="glass"
                      size="sm"
                      className="w-full h-11 flex items-center justify-center space-x-2 text-xs"
                      isLoading={oauthLoading === "github"}
                      onClick={() => handleOAuthSignIn("github")}
                    >
                      <Github className="w-4 h-4" />
                      <span>GitHub</span>
                    </Button>
                  )}
                  {FEATURE_FLAGS.ENABLE_GOOGLE_AUTH && (
                    <Button
                      type="button"
                      variant="glass"
                      size="sm"
                      className="w-full h-11 flex items-center justify-center space-x-2 text-xs"
                      isLoading={oauthLoading === "google"}
                      onClick={() => handleOAuthSignIn("google")}
                    >
                      <Chrome className="w-4 h-4" />
                      <span>Google</span>
                    </Button>
                  )}
                </div>
              )}

              {FEATURE_FLAGS.ENABLE_PHONE_AUTH && (
                <div className="mb-4">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled
                    className="w-full h-10 text-xs"
                    leftIcon={<Phone className="w-3.5 h-3.5" />}
                  >
                    Phone Login (Coming Soon)
                  </Button>
                </div>
              )}

              {(FEATURE_FLAGS.ENABLE_GITHUB_AUTH ||
                FEATURE_FLAGS.ENABLE_GOOGLE_AUTH ||
                FEATURE_FLAGS.ENABLE_PHONE_AUTH) && (
                <div className="relative flex items-center justify-center mb-6">
                  <div className="absolute inset-0 flex items-center">
                    <div
                      className="w-full border-t"
                      style={{ borderColor: "var(--border-subtle)" }}
                    ></div>
                  </div>
                  <span
                    className="relative px-3 text-xs uppercase tracking-widest font-mono rounded"
                    style={{
                      backgroundColor: "var(--background)",
                      color: "var(--text-muted)",
                    }}
                  >
                    Or continue with
                  </span>
                </div>
              )}

              <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Input
                  {...register("email")}
                  type="email"
                  label="Email Address"
                  placeholder="name@domain.com"
                  error={errors.email?.message}
                  leftIcon={<Mail className="w-4 h-4" />}
                />

                <div className="space-y-1.5">
                  <Input
                    {...register("password")}
                    type={showPassword ? "text" : "password"}
                    label="Password"
                    placeholder="••••••••"
                    error={errors.password?.message}
                    leftIcon={<Lock className="w-4 h-4" />}
                    rightElement={
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="text-slate-400 hover:text-slate-200 focus:outline-none transition-colors p-1"
                        aria-label={
                          showPassword ? "Hide password" : "Show password"
                        }
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    }
                  />
                  <div className="text-right mt-1">
                    <Link
                      href="/forgot-password"
                      className="text-xs text-indigo-400 hover:underline"
                    >
                      Forgot password?
                    </Link>
                  </div>
                </div>

                <RateLimitNotice seconds={retryAfterSeconds} />

                <Button
                  type="submit"
                  variant="premium"
                  className="w-full h-12 mt-6 text-sm font-semibold"
                  isLoading={isLoading}
                  disabled={!isHydrated || isLoading || isBlocked}
                  rightIcon={<ArrowRight className="w-4 h-4" />}
                >
                  {isBlocked ? `Try again in ${retryAfterSeconds}s` : "Log In to Dashboard"}
                </Button>
              </form>

              <div className="text-center mt-6 text-xs" style={{ color: "var(--text-secondary)" }}>
                Don&apos;t have an account?{" "}
                <Link
                  href="/signup"
                  className="text-indigo-400 font-semibold hover:underline"
                >
                  Sign up for free
                </Link>
              </div>
              <div
                className="flex items-center justify-center gap-4 mt-4 text-[11px]"
                style={{ color: "var(--text-muted)" }}
              >
                <Link href="/privacy" className="hover:underline">
                  Privacy Policy
                </Link>
                <span>&middot;</span>
                <Link href="/terms" className="hover:underline">
                  Terms of Service
                </Link>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      </div>
    </div>
  );
}
