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
import { signupSchema, type SignupFormValues } from "@/lib/auth/schemas";
import { checkClientAuthRateLimit, parseAuthRateLimitError } from "@/lib/auth/rateLimitUi";
import { RateLimitNotice, useRateLimitCountdown } from "@/components/auth/RateLimitNotice";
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
  Sparkles,
  User as UserIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import React from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

const COPYRIGHT_YEAR = 2026;

export default function SignupPage() {
  const router = useRouter();
  const [isLoading, setIsLoading] = React.useState(false);
  const [oauthLoading, setOauthLoading] = React.useState<"google" | "github" | null>(null);
  const [showPassword, setShowPassword] = React.useState(false);

  const [pendingVerificationEmail, setPendingVerificationEmail] = React.useState<string | null>(null);
  const [verificationCode, setVerificationCode] = React.useState("");
  const [isVerifying, setIsVerifying] = React.useState(false);
  const { retryAfterSeconds, isBlocked, applyFeedback, clearRateLimit } =
    useRateLimitCountdown();

  const handleOAuthSignUp = async (provider: "google" | "github") => {
    setOauthLoading(provider);
    try {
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
      console.error(`${provider} Sign Up Error:`, err);
      toast.error(`Failed to start ${provider} sign up.`);
      setOauthLoading(null);
    }
  };

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SignupFormValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: {
      name: "",
      email: "",
      password: "",
    },
  });

  const onSubmit = async (data: SignupFormValues) => {
    if (isBlocked) return;
    setIsLoading(true);
    try {
      const precheckBlocked = await checkClientAuthRateLimit("signup", data.email);
      if (precheckBlocked && applyFeedback(precheckBlocked)) {
        toast.error(precheckBlocked.message);
        return;
      }

      const supabase = createClient();
      const { data: signUpData, error } = await supabase.auth.signUp({
        email: data.email,
        password: data.password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
          data: {
            full_name: data.name,
          },
        },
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
        toast.error(error.message);
        return;
      }

      clearRateLimit();
      if (signUpData.session) {
        router.replace("/auth-callback");
        return;
      }

      setPendingVerificationEmail(data.email);
      toast.success("Verification email sent! Check your inbox.");
    } catch (err) {
      console.error("Sign-up error:", err);
      toast.error("Registration failed. Please check your details.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingVerificationEmail || !verificationCode.trim()) return;
    setIsVerifying(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.verifyOtp({
        email: pendingVerificationEmail,
        token: verificationCode.trim(),
        type: "signup",
      });

      if (error) {
        toast.error(error.message);
        return;
      }

      router.push("/auth-callback");
      router.refresh();
    } catch (err) {
      console.error("Verification error:", err);
      toast.error("Invalid verification code.");
    } finally {
      setIsVerifying(false);
    }
  };

  if (pendingVerificationEmail) {
    return (
      <div
        className="min-h-screen flex overflow-hidden relative items-center justify-center p-6 transition-colors duration-300"
        style={{ backgroundColor: "var(--background)", color: "var(--foreground)" }}
      >
        <ThemeToggle size="sm" className="fixed top-4 right-4 z-50" />
        <div className="dark:hidden absolute top-[-10%] right-[-10%] w-[50%] h-[50%] bg-indigo-500/5 rounded-full blur-[100px] pointer-events-none" />
        <div className="dark:hidden absolute bottom-[-10%] left-[-10%] w-[50%] h-[50%] bg-purple-500/5 rounded-full blur-[100px] pointer-events-none" />

        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.5 }}
          className="w-full max-w-md z-10"
        >
          <Card className="p-6 md:p-8 glass-panel">
            <CardHeader className="text-center pb-6">
              <div className="w-12 h-12 rounded-full bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-center mx-auto mb-4 text-indigo-400">
                <CompassIcon className="w-6 h-6 animate-pulse" />
              </div>
              <CardTitle className="text-2xl font-extrabold">
                Verify Your Email
              </CardTitle>
              <CardDescription className="text-xs">
                We sent a verification link and code to{" "}
                <span className="text-indigo-300 font-semibold">{pendingVerificationEmail}</span>.
                Click the link in your email or enter the 6-digit code below.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <Input
                  label="Verification Code (if provided)"
                  type="text"
                  placeholder="123456"
                  maxLength={8}
                  value={verificationCode}
                  onChange={(e) => setVerificationCode(e.target.value)}
                  className="text-center font-mono text-xl tracking-widest h-12"
                />

                <Button
                  type="submit"
                  variant="premium"
                  className="w-full h-12 text-sm font-semibold"
                  isLoading={isVerifying}
                >
                  Verify & Continue
                </Button>
              </form>
              <div className="text-center">
                <Link href="/login" className="text-xs text-indigo-400 hover:underline">
                  Back to log in
                </Link>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen flex overflow-hidden relative transition-colors duration-300"
      style={{ backgroundColor: "var(--background)", color: "var(--foreground)" }}
    >
      <ThemeToggle size="sm" className="fixed top-4 right-4 z-50" />
      <div className="dark:hidden absolute top-[-10%] right-[-10%] w-[50%] h-[50%] bg-indigo-500/5 rounded-full blur-[100px] pointer-events-none" />
      <div className="dark:hidden absolute bottom-[-10%] left-[-10%] w-[50%] h-[50%] bg-purple-500/5 rounded-full blur-[100px] pointer-events-none" />

      <div
        className="hidden lg:flex lg:w-[45%] border-r flex-col justify-between p-12 relative overflow-hidden"
        style={{ backgroundColor: "var(--surface-primary)", borderColor: "var(--border-subtle)" }}
      >
        <div className="absolute inset-0 grid-bg opacity-30 pointer-events-none" />
        <div className="dark:hidden absolute top-[20%] right-1/2 translate-x-1/2 w-80 h-80 rounded-full bg-purple-600/10 blur-[80px] pointer-events-none pulse-glow" />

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
          <div className="flex items-center space-x-2 text-purple-400 mb-4 font-mono text-xs uppercase tracking-wider">
            <Sparkles
              className="w-4 h-4 text-purple-400 animate-spin"
              style={{ animationDuration: "3s" }}
            />
            <span>Personalized Project Roadmap</span>
          </div>
          <h2 className="text-2xl font-bold text-gradient-purple mb-2 leading-tight">
            Go From Resume to Job-Ready Portfolio.
          </h2>
          <p
            className="text-sm leading-relaxed mb-6"
            style={{ color: "var(--text-secondary)" }}
          >
            Upload your resume, pick your target role, and build 9 curated
            projects with clear milestones and a live Readiness Score.
          </p>

          <div
            className="flex items-center justify-between text-xs font-semibold p-3 rounded-xl border"
            style={{
              color: "var(--text-secondary)",
              backgroundColor: "var(--hover-bg)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <span>GitHub optional</span>
            <span className="text-indigo-300">Free for students</span>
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
                Create your account
              </CardTitle>
              <CardDescription>
                Start your guided career readiness journey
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
                      onClick={() => handleOAuthSignUp("github")}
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
                      onClick={() => handleOAuthSignUp("google")}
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
                    Phone Signup (Coming Soon)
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
                    Or register with
                  </span>
                </div>
              )}

              <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Input
                  {...register("name")}
                  type="text"
                  label="Full Name"
                  placeholder="Jane Doe"
                  error={errors.name?.message}
                  leftIcon={<UserIcon className="w-4.5 h-4.5" />}
                />

                <Input
                  {...register("email")}
                  type="email"
                  label="Email Address"
                  placeholder="name@domain.com"
                  error={errors.email?.message}
                  leftIcon={<Mail className="w-4.5 h-4.5" />}
                />

                <Input
                  {...register("password")}
                  type={showPassword ? "text" : "password"}
                  label="Password"
                  placeholder="••••••••"
                  error={errors.password?.message}
                  leftIcon={<Lock className="w-4.5 h-4.5" />}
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

                <RateLimitNotice seconds={retryAfterSeconds} />

                <Button
                  type="submit"
                  variant="premium"
                  className="w-full h-12 mt-6 text-sm font-semibold"
                  isLoading={isLoading}
                  disabled={isLoading || isBlocked}
                  rightIcon={<ArrowRight className="w-4 h-4" />}
                >
                  {isBlocked
                    ? `Try again in ${retryAfterSeconds}s`
                    : "Create Account & Onboard"}
                </Button>
              </form>

              <p
                className="text-center mt-4 text-[11px] leading-relaxed"
                style={{ color: "var(--text-muted)" }}
              >
                By creating an account, I agree to the{" "}
                <Link href="/terms" className="text-indigo-400 hover:underline">
                  Terms of Service
                </Link>{" "}
                and{" "}
                <Link href="/privacy" className="text-indigo-400 hover:underline">
                  Privacy Policy
                </Link>
                .
              </p>

              <div className="text-center mt-4 text-xs" style={{ color: "var(--text-secondary)" }}>
                Already have an account?{" "}
                <Link
                  href="/login"
                  className="text-indigo-400 font-semibold hover:underline"
                >
                  Log in
                </Link>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      </div>
    </div>
  );
}
