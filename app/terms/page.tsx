import type { Metadata } from 'next';
import Link from 'next/link';
import { Navbar } from '@/components/layout/Navbar';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';

export const metadata: Metadata = {
  title: 'Terms of Service',
  description:
    'Terms of Service governing student and learner access to ProjectPilot AI, GitHub integration, AI Mentor guidance, and account management.',
};

export default function TermsOfServicePage() {
  return (
    <div
      className="flex flex-col min-h-screen"
      style={{ backgroundColor: 'var(--background)', color: 'var(--foreground)' }}
    >
      <Navbar />

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-6">
        <div className="space-y-2">
          <h1
            className="text-3xl sm:text-4xl font-extrabold tracking-tight"
            style={{ color: 'var(--text-primary)' }}
          >
            Terms of Service
          </h1>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            Effective date: December 2026 &middot; Operator: [Operator Name] ([Contact Email])
          </p>
        </div>

        <Card hoverEffect={false}>
          <CardHeader>
            <CardTitle className="text-lg">1. Using ProjectPilot AI</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            <p>
              ProjectPilot AI is a career-readiness and guided project learning platform provided by{' '}
              <strong style={{ color: 'var(--text-primary)' }}>[Operator Name]</strong>. By creating an
              account or using the application, you agree to these Terms and our{' '}
              <Link href="/privacy" className="underline" style={{ color: 'var(--color-primary)' }}>
                Privacy Policy
              </Link>
              .
            </p>
          </CardContent>
        </Card>

        <Card hoverEffect={false}>
          <CardHeader>
            <CardTitle className="text-lg">2. Accounts &amp; Your Content</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            <p>
              You are responsible for keeping your account credentials secure and only submitting
              resumes, text, and GitHub repositories you are authorized to share. You retain ownership
              of your uploaded resumes and linked code repositories.
            </p>
          </CardContent>
        </Card>

        <Card hoverEffect={false}>
          <CardHeader>
            <CardTitle className="text-lg">3. Acceptable Use &amp; Rate Limits</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            <p>
              Do not attempt to bypass authentication, probe other users&apos; data, abuse AI Mentor or
              resume-parsing endpoints, or circumvent rate limits. We enforce automated rate limits and
              may suspend accounts engaging in abusive traffic.
            </p>
          </CardContent>
        </Card>

        <Card hoverEffect={false}>
          <CardHeader>
            <CardTitle className="text-lg">4. AI Guidance &amp; Educational Disclaimer</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            <p>
              Project roadmaps, readiness scores, and AI Mentor replies are educational guidance only.
              AI-generated suggestions (powered by Google Gemini) may contain errors and do not
              guarantee employment or interview outcomes. Always review code and security practices
              before deploying your own projects.
            </p>
          </CardContent>
        </Card>

        <Card hoverEffect={false}>
          <CardHeader>
            <CardTitle className="text-lg">5. Account Deletion &amp; Contact</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            <p>
              You may export your data or delete your account from Settings at any time. Soft-deleted
              accounts remain recoverable for 30 days before permanent removal. Questions about these
              Terms can be sent to <strong style={{ color: 'var(--text-primary)' }}>[Contact Email]</strong>.
            </p>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
