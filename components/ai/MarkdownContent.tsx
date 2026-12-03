'use client';

import React, { useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import CodeBlock from '@/components/ai/CodeBlock';
import { sanitizeExternalUrl, sanitizeStreamingMarkdown } from '@/lib/ai/markdown';

export interface MarkdownContentProps {
  content: string;
  isStreaming?: boolean;
  className?: string;
}

/**
 * Safely renders assistant GFM markdown without dangerouslySetInnerHTML or raw HTML.
 * Links only allow http/https and always open in a new tab with noopener noreferrer.
 * Fenced code blocks reuse CodeBlock with a language badge and Copy button.
 */
export default function MarkdownContent({
  content,
  isStreaming = false,
  className,
}: MarkdownContentProps) {
  const safeContent = useMemo(
    () => (isStreaming ? sanitizeStreamingMarkdown(content) : content),
    [content, isStreaming],
  );

  return (
    <div className={`text-xs sm:text-sm leading-relaxed text-slate-200 break-words space-y-2 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 ${className ?? ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => sanitizeExternalUrl(url) ?? ''}
        components={{
          h1: ({ children }) => (
            <h3 className="text-sm sm:text-base font-bold text-white mt-3 mb-1">{children}</h3>
          ),
          h2: ({ children }) => (
            <h4 className="text-sm font-bold text-white mt-2.5 mb-1">{children}</h4>
          ),
          h3: ({ children }) => (
            <h5 className="text-xs sm:text-sm font-semibold text-indigo-200 mt-2 mb-1">{children}</h5>
          ),
          h4: ({ children }) => (
            <h6 className="text-xs sm:text-sm font-semibold text-indigo-200 mt-2 mb-0.5">{children}</h6>
          ),
          p: ({ children }) => <p className="leading-relaxed my-1.5">{children}</p>,
          strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
          em: ({ children }) => <em className="italic text-slate-100">{children}</em>,
          ul: ({ children }) => (
            <ul className="list-disc pl-5 my-1.5 space-y-1 text-slate-200">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="list-decimal pl-5 my-1.5 space-y-1 text-slate-200">{children}</ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-indigo-500/40 pl-3 my-2 text-slate-300 italic">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="border-white/10 my-3" />,
          a: ({ href, children }) => {
            const safeHref = sanitizeExternalUrl(href);
            if (!safeHref) {
              return <span className="text-slate-300">{children}</span>;
            }
            return (
              <a
                href={safeHref}
                target="_blank"
                rel="noopener noreferrer"
                className="text-indigo-300 underline decoration-indigo-400/50 hover:text-indigo-200 transition-colors"
              >
                {children}
              </a>
            );
          },
          pre: ({ children }) => {
            const childArray = React.Children.toArray(children);
            const firstChild = childArray[0];
            if (React.isValidElement<{ className?: string; children?: React.ReactNode }>(firstChild)) {
              const langMatch = /language-([\w-]+)/.exec(firstChild.props.className || '');
              const rawCode = String(firstChild.props.children ?? '').replace(/\n$/, '');
              return <CodeBlock code={rawCode} language={langMatch?.[1] || 'text'} />;
            }
            return (
              <CodeBlock
                code={childArray.map((c) => String(c ?? '')).join('').replace(/\n$/, '')}
                language="text"
              />
            );
          },
          code: ({ className: codeClassName, children }) => {
            const langMatch = /language-([\w-]+)/.exec(codeClassName || '');
            if (langMatch) {
              return <code className={codeClassName}>{children}</code>;
            }
            return (
              <code className="rounded bg-white/10 border border-white/10 px-1.5 py-0.5 font-mono text-[0.85em] text-indigo-200">
                {children}
              </code>
            );
          },
          table: ({ children }) => (
            <div className="my-2.5 overflow-x-auto rounded-xl border border-white/10">
              <table className="w-full border-collapse text-left text-xs">{children}</table>
            </div>
          ),
          thead: ({ children }) => <thead className="bg-white/5 text-white">{children}</thead>,
          th: ({ children }) => (
            <th className="border-b border-white/10 px-3 py-2 font-semibold">{children}</th>
          ),
          td: ({ children }) => (
            <td className="border-t border-white/5 px-3 py-2 text-slate-300">{children}</td>
          ),
        }}
      >
        {safeContent}
      </ReactMarkdown>
    </div>
  );
}
