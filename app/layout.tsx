import SonnerProvider from "@/components/providers/SonnerProvider";
import { ThemeProvider } from "@/lib/ThemeProvider";
import { getSiteUrl } from "@/lib/siteUrl";
import type { Metadata, Viewport } from "next";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";

import "./globals.css";

const siteUrl = getSiteUrl();

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('projectpilot-theme');if(t!=='light'&&t!=='dark'){t=(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches)?'light':'dark';}var r=document.documentElement;r.setAttribute('data-theme',t);r.classList.toggle('dark',t==='dark');r.style.colorScheme=t;var c=t==='light'?'#f3f2ff':'#050505';var m=document.querySelector('meta[name="theme-color"]');if(m){m.setAttribute('content',c);}localStorage.removeItem('projectpilot-accent');}catch(e){}})();`;

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f3f2ff' },
    { media: '(prefers-color-scheme: dark)', color: '#050505' },
  ],
};

export const metadata: Metadata = {
  title: {
    default: "ProjectPilot AI — Choose the Right Career Project",
    template: "%s | ProjectPilot AI",
  },
  description:
    "Your intelligent career co-pilot that scans your resume and GitHub, identifies skill gaps, and recommends professional-grade project roadmaps with dedicated AI mentors.",
  metadataBase: new URL(siteUrl),
  openGraph: {
    title: 'ProjectPilot AI — Choose the Right Career Project',
    description:
      'Your intelligent career co-pilot that scans your resume and GitHub, identifies skill gaps, and recommends professional-grade project roadmaps with dedicated AI mentors.',
    url: siteUrl,
    siteName: 'ProjectPilot AI',
    locale: 'en_US',
    type: 'website',
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'ProjectPilot AI',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ProjectPilot AI — Choose the Right Career Project',
    description:
      'Your intelligent career co-pilot that scans your resume and GitHub, identifies skill gaps, and recommends professional-grade project roadmaps with dedicated AI mentors.',
    images: ['/og-image.png'],
  },
  robots: {
    index: true,
    follow: true,
  },
  alternates: {
    canonical: siteUrl,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col overflow-x-hidden" suppressHydrationWarning>
        <ThemeProvider>
          {children}
          <SonnerProvider />
        </ThemeProvider>
      </body>
    </html>
  );
}