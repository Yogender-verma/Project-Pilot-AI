"use client";

import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { createClient } from "@/lib/supabase/client";
import { checkClientAuthRateLimit, parseAuthRateLimitError } from "@/lib/auth/rateLimitUi";
import { RateLimitNotice, useRateLimitCountdown } from "@/components/auth/RateLimitNotice";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, Compass as CompassIcon, Mail, Send } from "lucide-react";
import Link from "next/link";
import React from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import * as zod from "zod";

const forgotPasswordSchema = zod.object({
  email: zod.string().email("Please enter a valid email address"),
});

type ForgotPasswordValues = zod.infer<typeof forgotPasswordSchema>;

export default function ForgotPasswordPage() {
  const [isLoading, setIsLoading] = React.useState(false);
  const [sent, setSent] = React.useState(false);
  const { retryAfterSeconds, isBlocked, applyFeedback, clearRateLimit } =
    useRateLimitCountdown();

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ForgotPasswordValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  });

  const onSubmit = async (data: ForgotPasswordValues) => {
    if (isBlocked) return;
    setIsLoading(true);
    try {
      const precheckBlocked = await checkClientAuthRateLimit("forgot-password", data.email);
      if (precheckBlocked && applyFeedback(precheckBlocked)) {
        toast.error(precheckBlocked.message);
        return;
      }

      const supabase = createClient();
      const { error } = await supabase.auth.resetPasswordForEmail(data.email, {
        redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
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
      setSent(true);
      toast.success("Password reset email sent. Check your inbox.");
    } catch (err) {
      console.error("Password reset error:", err);
      toast.error("Failed to send reset link. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div
      className="min-h-screen flex items-center justify-center p-6 relative overflow-hidden transition-colors duration-300"
      style={{ backgroundColor: "var(--background)", color: "var(--foreground)" }}
    >
      <ThemeToggle size="sm" className="fixed top-4 right-4 z-50" />
      <div className="dark:hidden absolute top-[-10%] left-[-10%] w-[50%] h-[50%] bg-indigo-500/5 rounded-full blur-[100px] pointer-events-none" />
      <div className="w-full max-w-md z-10">
        <Card className="p-4 md:p-6">
          <CardHeader className="text-center pb-4">
            <div className="w-12 h-12 rounded-full bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-center mx-auto mb-3 text-indigo-400">
              <CompassIcon className="w-6 h-6" />
            </div>
            <CardTitle className="text-2xl font-extrabold">
              Reset your password
            </CardTitle>
            <CardDescription>
              {sent
                ? "We sent a password reset link to your email address."
                : "Enter your email and we will send you a reset link."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {!sent ? (
              <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Input
                  {...register("email")}
                  type="email"
                  label="Email Address"
                  placeholder="you@example.com"
                  error={errors.email?.message}
                  leftIcon={<Mail className="w-4 h-4" />}
                />
                <RateLimitNotice seconds={retryAfterSeconds} />

                <Button
                  type="submit"
                  variant="premium"
                  className="w-full h-11 text-sm font-semibold"
                  isLoading={isLoading}
                  disabled={isLoading || isBlocked}
                  rightIcon={<Send className="w-4 h-4" />}
                >
                  {isBlocked ? `Try again in ${retryAfterSeconds}s` : "Send Reset Link"}
                </Button>
              </form>
            ) : (
              <p
                className="text-xs text-center leading-relaxed bg-indigo-500/10 border border-indigo-500/20 rounded-xl p-4"
                style={{ color: "var(--text-secondary)" }}
              >
                Click the link in your email to choose a new password.
              </p>
            )}

            <div className="text-center pt-2">
              <Link
                href="/login"
                className="inline-flex items-center text-xs text-indigo-400 font-semibold hover:underline"
              >
                <ArrowLeft className="w-3.5 h-3.5 mr-1" />
                Back to log in
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
