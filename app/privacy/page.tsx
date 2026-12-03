import type { Metadata } from 'next';
import Link from 'next/link';
import { Navbar } from '@/components/layout/Navbar';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description:
    'Learn how ProjectPilot AI handles your account email, resume PDFs, GitHub tokens, Gemini AI requests, cookies, data exports, and 30-day account deletion.',
};

export default function PrivacyPolicyPage() {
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
            Privacy Policy
          </h1>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            Effective date: December 2026 &middot; Operator: [Operator Name] ([Contact Email])
          </p>
        </div>

        <Card hoverEffect={false}>
          <CardHeader>
            <CardTitle className="text-lg">1. What Information We Collect</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            <p>
              <strong style={{ color: 'var(--text-primary)' }}>Account &amp; Profile:</strong> Your email
              address, optional full name, weekly study hours, browser timezone, selected dream role,
              and optional reference links (such as a LinkedIn or GitHub profile URL) managed through
              Supabase Authentication and PostgreSQL.
            </p>
            <p>
              <strong style={{ color: 'var(--text-primary)' }}>Resume PDFs &amp; Extracted Skills:</strong>{' '}
              Resume PDFs you upload are stored in a private Supabase Storage bucket and accessed only
              via short-lived signed URLs. Extracted structured resume profiles and confirmed/manual
              skills are stored in our database.
            </p>
            <p>
              <strong style={{ color: 'var(--text-primary)' }}>Optional GitHub Connection:</strong> If
              you connect GitHub, your OAuth access token is encrypted at rest before saving. We store
              cached repository languages/topics, commit counts, commit messages for milestone detection,
              and linked repository names.
            </p>
            <p>
              <strong style={{ color: 'var(--text-primary)' }}>AI Mentor Conversations:</strong> Your AI
              Mentor sessions and messages are saved so you can revisit conversation history across
              sessions.
            </p>
          </CardContent>
        </Card>

        <Card hoverEffect={false}>
          <CardHeader>
            <CardTitle className="text-lg">2. Third-Party AI Processing (Google Gemini)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            <p>
              When you parse a resume, generate a project roadmap, or message the AI Mentor, the text
              you submit along with relevant career context (target role, skill gaps, active projects,
              and chat prompts) is sent to Google&apos;s Gemini API to produce your response. We never send
              your raw GitHub OAuth token or password to Gemini.
            </p>
          </CardContent>
        </Card>

        <Card hoverEffect={false}>
          <CardHeader>
            <CardTitle className="text-lg">3. Cookies &amp; Browser Local Storage</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            <p>
              <strong style={{ color: 'var(--text-primary)' }}>Session &amp; Security Cookies:</strong>{' '}
              HTTP cookies are used solely for Supabase authentication sessions and short-lived OAuth
              state verification (<code className="font-mono text-xs">gh_oauth_nonce</code>) when
              linking GitHub. We do not use third-party advertising trackers.
            </p>
            <p>
              <strong style={{ color: 'var(--text-primary)' }}>Local Storage:</strong> Browser local
              storage saves your light/dark theme (<code className="font-mono text-xs">projectpilot-theme</code>) and
              active AI Mentor session selection.
            </p>
          </CardContent>
        </Card>

        <Card hoverEffect={false}>
          <CardHeader>
            <CardTitle className="text-lg">4. Data Export &amp; Account Deletion</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            <p>
              <strong style={{ color: 'var(--text-primary)' }}>Export:</strong> You can download a JSON
              copy of your profile, skills, roadmaps, activity history, readiness snapshots, and AI
              Mentor chats anytime from{' '}
              <Link href="/dashboard/settings" className="underline" style={{ color: 'var(--color-primary)' }}>
                Settings
              </Link>
              .
            </p>
            <p>
              <strong style={{ color: 'var(--text-primary)' }}>30-Day Deletion &amp; Purge:</strong>{' '}
              Deleting your account immediately blocks access and starts a 30-day recovery period
              (during which you can restore it after signing in). After 30 days, our automated cleanup
              permanently deletes your database records and uploaded resume PDFs.
            </p>
          </CardContent>
        </Card>

        <Card hoverEffect={false}>
          <CardHeader>
            <CardTitle className="text-lg">5. Contact</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            <p>
              Questions or privacy requests can be sent to <strong style={{ color: 'var(--text-primary)' }}>[Operator Name]</strong>{' '}
              at <strong style={{ color: 'var(--text-primary)' }}>[Contact Email]</strong>. Review our{' '}
              <Link href="/terms" className="underline" style={{ color: 'var(--color-primary)' }}>
                Terms of Service
              </Link>{' '}
              for usage guidelines.
            </p>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
