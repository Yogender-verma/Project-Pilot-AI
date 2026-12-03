'use client';

import { Navbar } from '@/components/layout/Navbar';
import { getSiteUrl } from '@/lib/siteUrl';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { motion } from 'framer-motion';
import {
  Activity,
  ArrowRight,
  Check,
  ChevronRight,
  Cpu,
  GitBranch,
  GraduationCap,
  Layers,
  Sparkles,
  Terminal,
  TrendingUp
} from 'lucide-react';
import Link from 'next/link';
import Script from 'next/script';

const SAMPLE_PROJECT = {
  title: 'Full-Stack Notes App',
  summary: 'A React front end talking to an Express and PostgreSQL back end.',
  stack: ['React', 'Node.js', 'Express', 'PostgreSQL', 'REST API', 'Data Fetching'],
  milestones: [
    'Configure env templates and notes database table',
    'Build Express CRUD API backed by PostgreSQL',
    'Scaffold React client connected via API helper',
    'Enforce strict CORS origin and integration checks',
    'Publish full-stack README and setup walkthrough',
  ],
};

export default function MarketingPage() {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'ProjectPilot AI',
    applicationCategory: 'EducationalApplication',
    operatingSystem: 'Web',
    description:
      'Your career co-pilot that analyzes your resume and GitHub, identifies skill gaps against your dream role, and builds project roadmaps with a grounded AI mentor.',
    url: getSiteUrl(),
  };

  const workflowSteps = [
    {
      num: '01',
      title: 'Analyze Your Profile',
      desc: 'Connect your GitHub and upload your resume. We extract skills from your resume and repository languages to build your skill profile.'
    },
    {
      num: '02',
      title: 'Find Your Gaps',
      desc: 'Select your dream career role. We compare your current skills against the skills your dream role needs to surface weak and missing gaps.'
    },
    {
      num: '03',
      title: 'Build Guided Projects',
      desc: 'Follow a personalized 9-project roadmap across Easy, Medium, and Hard tiers with step-by-step build theory and AI mentor guidance.'
    },
    {
      num: '04',
      title: 'Track Commits & Progress',
      desc: 'Link your GitHub repositories so commits complete milestones, update your activity heatmap and streak, and raise your Readiness Score.'
    }
  ];

  const features = [
    {
      icon: Cpu,
      title: 'AI Resume Engine',
      desc: 'Upload your resume PDF or paste text to extract your technical skills and compare them directly against the skills your dream role needs.'
    },
    {
      icon: GitBranch,
      title: 'GitHub Scanner',
      desc: 'Connect your GitHub account to analyze repository languages, track commit activity across linked repos, and measure coding consistency.'
    },
    {
      icon: Sparkles,
      title: 'AI Mentor',
      desc: 'Chat with a context-aware mentor that knows your active projects, missing skills, and progress whenever you need help.'
    },
    {
      icon: Layers,
      title: '5 Commit Milestones per Project',
      desc: 'Break every project into 5 concrete milestones that complete from your GitHub commit messages when you link a repo.'
    },
    {
      icon: TrendingUp,
      title: 'Career Readiness Score',
      desc: 'Track your Career Readiness Score across skills, projects, and coding consistency as you confirm skills and complete milestones.'
    },
    {
      icon: Terminal,
      title: 'Project Theory & Resources',
      desc: 'Follow structured theory walkthroughs, learning paths, and curated documentation and video guides for missing skills.'
    }
  ];

  return (
    <>
      <Script
        id="json-ld"
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      
      {/* 
       * Root wrapper — uses CSS custom property vars so the entire page flips
       * correctly in both dark and light themes. No hardcoded hex colours.
       */}
      <div
        className="flex flex-col min-h-screen relative overflow-hidden"
        style={{ backgroundColor: 'var(--background)', color: 'var(--foreground)' }}
      >
        {/* Background ambient glow blobs */}
        <div className="dark:hidden absolute top-0 left-1/2 -translate-x-1/2 w-full max-w-7xl h-[600px] pointer-events-none z-0">
          <div
            className="absolute top-[-10%] left-[20%] w-[40%] h-[40%] rounded-full blur-[120px]"
            style={{
              backgroundColor: "rgba(var(--color-primary-rgb),0.10)",
            }}
          />
          <div
            className="absolute top-[-5%] right-[20%] w-[35%] h-[35%] rounded-full blur-[100px]"
            style={{
              backgroundColor: "rgba(var(--color-primary-rgb),0.10)",
            }}
          />
        </div>

        <Navbar />

        <main className="flex-1 relative z-10">

          {/* ── HERO ──────────────────────────────────────────────────── */}
          <section className="relative pt-20 pb-20 md:pt-32 md:pb-28">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">

              {/* Headline */}
              <motion.h1
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.7, delay: 0.1 }}
                className="text-4xl sm:text-6xl md:text-7xl font-extrabold tracking-tight mb-6"
                style={{ color: 'var(--text-primary)' }}
              >
                Stop Guessing What To <br />
                <span className="text-gradient">Build Next.</span>
              </motion.h1>

              {/* Subheadline */}
              <motion.p
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.7, delay: 0.2 }}
                className="text-base sm:text-xl md:text-2xl max-w-3xl mx-auto mb-10 leading-relaxed"
                style={{ color: 'var(--text-secondary)' }}
              >
                ProjectPilot AI extracts skills from your resume and GitHub, compares them
                to your dream role, and builds structured project roadmaps tracked through
                your commits.
              </motion.p>

              {/* CTAs */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.7, delay: 0.3 }}
                className="flex flex-col items-center justify-center mb-20"
              >
                <div className="flex flex-col sm:flex-row items-center justify-center space-y-4 sm:space-y-0 sm:space-x-4">
                  <Link href="/signup">
                    <Button variant="premium" size="lg" className="w-full sm:w-auto h-14 px-8 text-base" rightIcon={<ArrowRight className="w-5 h-5" />}>
                      Sign Up (Free)
                    </Button>
                  </Link>
                  <Link href="/login">
                    <Button variant="glass" size="lg" className="w-full sm:w-auto h-14 px-8 text-base">
                      Sign In
                    </Button>
                  </Link>
                </div>
                <p className="text-xs sm:text-sm font-medium mt-4" style={{ color: 'var(--text-muted)' }}>
                  Free for students
                </p>
              </motion.div>

              {/* Hero preview mockup widget */}
              <motion.div
                initial={{ opacity: 0, y: 40 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.8, delay: 0.4 }}
                className="w-full max-w-5xl mx-auto glass-panel p-2.5 rounded-3xl shadow-[0_20px_50px_rgba(0,0,0,0.25)] relative group"
                style={{ borderColor: 'var(--border-medium)' }}
              >
                <div
                  className="absolute -inset-0.5 rounded-3xl blur opacity-20 group-hover:opacity-30 transition-opacity duration-300"
                  style={{
                    background: `linear-gradient(90deg, rgba(var(--color-primary-rgb),0.15), var(--color-primary), rgba(var(--color-primary-rgb),0.15))`,
                  }}
                />

                {/* Mock dashboard */}
                <div
                  className="relative rounded-[22px] overflow-hidden border md:min-h-[420px] flex flex-col md:flex-row"
                  style={{
                    backgroundColor: 'var(--surface-primary)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  {/* Left panel: mock onboarding */}
                  <div
                    className="w-full md:w-[45%] border-b md:border-b-0 md:border-r p-6 flex flex-col justify-between text-left"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      backgroundColor: 'var(--surface-secondary)',
                    }}
                  >
                    <div>
                      <div
                        className="flex items-center space-x-2 mb-4"
                        style={{
                          color: "var(--color-primary)"
                        }}
                      >
                        <GraduationCap className="w-5 h-5 animate-pulse" />
                        <span className="text-xs font-bold tracking-wider uppercase">Role Skill Gap Scan</span>
                      </div>
                      <h3 className="text-lg font-bold mb-2" style={{ color: 'var(--text-primary)' }}>
                        Comparing Resume &amp; GitHub...
                      </h3>
                      <p className="text-xs mb-4" style={{ color: 'var(--text-muted)' }}>
                        Match your current skills against the skills your dream role needs.
                      </p>

                      <div className="space-y-2.5">
                        {[
                          { label: 'React & JavaScript', badge: <Badge variant="success">Matched</Badge> },
                          { label: 'Node.js & Express', badge: <Badge variant="warning">Weak Skill</Badge> },
                          { label: 'PostgreSQL', badge: <Badge variant="danger">Missing Gap</Badge> },
                        ].map(({ label, badge }) => (
                          <div
                            key={label}
                            className="flex items-center justify-between p-2.5 rounded-xl border text-xs"
                            style={{
                              backgroundColor: 'var(--hover-bg)',
                              borderColor: 'var(--border-subtle)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            <span>{label}</span>
                            {badge}
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="mt-6 flex items-center justify-between text-[11px] font-mono" style={{ color: 'var(--text-muted)' }}>
                      <span>Full-Stack Developer Path</span>
                      <span>Ready for Generation</span>
                    </div>
                  </div>

                  {/* Right panel: recommended project */}
                  <div
                    className="flex-1 p-6 text-left flex flex-col justify-between"
                    style={{ backgroundColor: 'var(--surface-card)' }}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <Badge variant="glow">Recommended Project</Badge>
                        <span
                          className="text-[10px] font-mono uppercase tracking-wider"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          Example
                        </span>
                      </div>
                      <h3 className="text-xl font-bold mb-1.5" style={{ color: 'var(--text-primary)' }}>
                        {SAMPLE_PROJECT.title}
                      </h3>
                      <p className="text-xs mb-3.5" style={{ color: 'var(--text-muted)' }}>
                        {SAMPLE_PROJECT.summary}
                      </p>

                      <div className="flex flex-wrap gap-1.5 mb-4">
                        {SAMPLE_PROJECT.stack.map((tech) => (
                          <span
                            key={tech}
                            className="px-2 py-0.5 border text-[10px] font-semibold rounded-md"
                            style={{
                              color: "var(--color-primary)",
                              backgroundColor: "rgba(var(--color-primary-rgb),0.10)",
                              borderColor: "rgba(var(--color-primary-rgb),0.25)",
                            }}
                          >
                            {tech}
                          </span>
                        ))}
                      </div>

                      <div className="space-y-1.5 mb-4">
                        {SAMPLE_PROJECT.milestones.map((milestone, index) => (
                          <div
                            key={milestone}
                            className="flex items-center space-x-2 text-[11px]"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            <span
                              className="font-mono text-[10px] font-bold shrink-0"
                              style={{ color: 'var(--color-primary)' }}
                            >
                              0{index + 1}
                            </span>
                            <span className="truncate">{milestone}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div
                      className="flex items-center justify-between p-3 rounded-xl border"
                      style={{
                        backgroundColor: 'var(--hover-bg)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div className="flex items-center space-x-2">
                        <Activity
                          className="w-4 h-4 animate-pulse"
                          style={{
                            color: "var(--color-primary)",
                          }}
                        />
                        <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                          5 Commit Milestones
                        </span>
                      </div>
                      <span
                        className="text-xs font-bold flex items-center"
                        style={{
                          color: "var(--color-primary)"
                        }}
                      >
                        Generate Roadmap <ChevronRight className="w-3 h-3 ml-0.5" />
                      </span>
                    </div>
                  </div>
                </div>
              </motion.div>
            </div>
          </section>

          {/* ── WORKFLOW ──────────────────────────────────────────────── */}
          <section
            id="workflow"
            className="py-24 border-t dot-bg"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--surface-secondary)',
            }}
          >
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
              <div className="text-center mb-16">
                <Badge variant="primary" className="mb-4">App Flow</Badge>
                <h2 className="text-3xl sm:text-4xl font-extrabold mb-4" style={{ color: 'var(--text-primary)' }}>
                  The Four-Step Career Pilot
                </h2>
                <p className="max-w-2xl mx-auto text-sm sm:text-base" style={{ color: 'var(--text-secondary)' }}>
                  Follow four clear steps from skill-gap analysis to commit-verified project completion.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
                {workflowSteps.map((step, idx) => (
                  <Card key={idx} hoverEffect={true} glowColor="var(--color-primary)">
                    <CardHeader className="flex flex-row items-center justify-between pb-2">
                      <span
                        className="text-4xl font-black select-none font-mono"
                        style={{
                          color: "rgba(var(--color-primary-rgb),0.30)"
                        }}
                      >
                        {step.num}
                      </span>
                      <div
                        className="p-1.5 rounded-lg"
                        style={{
                          backgroundColor: "rgba(var(--color-primary-rgb),0.10)",
                          color: "var(--color-primary)"
                        }}
                      >
                        <Check className="w-4 h-4" />
                      </div>
                    </CardHeader>
                    <CardContent className="pt-2 text-left">
                      <h3 className="text-lg font-bold mb-2" style={{ color: 'var(--text-primary)' }}>
                        {step.title}
                      </h3>
                      <p className="text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {step.desc}
                      </p>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </div>
          </section>

          {/* ── FEATURES ──────────────────────────────────────────────── */}
          <section
            id="features"
            className="py-24 border-t relative"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <div
              className="dark:hidden absolute top-1/2 left-1/4 -translate-y-1/2 w-96 h-96 rounded-full blur-[80px] pointer-events-none"
              style={{
                backgroundColor: "rgba(var(--color-primary-rgb),0.05)",
              }}
            />

            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
              <div className="text-center mb-20">
                <Badge variant="primary" className="mb-4">Features</Badge>
                <h2 className="text-3xl sm:text-4xl font-extrabold mb-4" style={{ color: 'var(--text-primary)' }}>
                  Everything You Need To Build With Purpose
                </h2>
                <p className="max-w-2xl mx-auto text-sm sm:text-base" style={{ color: 'var(--text-secondary)' }}>
                  Move past generic tutorials with structured project roadmaps, build theory,
                  and milestone checks matched to the skills your dream role needs.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                {features.map((feature, idx) => {
                  const Icon = feature.icon;
                  return (
                    <Card key={idx} hoverEffect={true} glowColor="var(--color-primary)">
                      <CardHeader className="flex flex-row items-center space-x-3.5 pb-2">
                        <div
                          className="p-3 rounded-xl"
                          style={{
                            backgroundColor: "rgba(var(--color-primary-rgb),0.10)",
                            color: "var(--color-primary)"
                          }}
                        >
                          <Icon className="w-5 h-5" />
                        </div>
                        <CardTitle className="text-base font-bold">{feature.title}</CardTitle>
                      </CardHeader>
                      <CardContent className="pt-2 text-left">
                        <p className="text-xs sm:text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          {feature.desc}
                        </p>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            </div>
          </section>

        </main>

        <footer
          className="relative z-10 border-t py-6 px-4 sm:px-6 lg:px-8"
          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
        >
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
            <span>&copy; 2026 ProjectPilot AI</span>
            <div className="flex items-center gap-5">
              <Link href="/privacy" className="hover:underline" style={{ color: 'var(--text-secondary)' }}>
                Privacy Policy
              </Link>
              <Link href="/terms" className="hover:underline" style={{ color: 'var(--text-secondary)' }}>
                Terms of Service
              </Link>
            </div>
          </div>
        </footer>
      </div>
    </>
  );
}
