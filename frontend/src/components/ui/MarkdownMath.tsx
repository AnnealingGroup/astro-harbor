import React from "react";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { CodeCopyButton } from "./CodeCopyButton";

function extractNodeText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractNodeText).join("");
  }
  if (React.isValidElement(node) && node.props) {
    return extractNodeText((node.props as { children?: React.ReactNode }).children);
  }
  return "";
}

export const MarkdownMath: React.FC<{ content: string; className?: string }> = ({ content, className = "" }) => {
  return (
    <div className={`markdown-math text-xs leading-relaxed ${className}`} style={{ color: "var(--ink-secondary)" }}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          h1: ({ children }) => (
            <h1 className="mb-2.5 mt-1 text-base font-semibold tracking-tight" style={{ color: "var(--ink-primary)" }}>
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mb-2 mt-4 text-sm font-semibold tracking-tight" style={{ color: "var(--ink-primary)" }}>
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mb-1.5 mt-3 text-xs font-semibold" style={{ color: "var(--accent-strong)" }}>
              {children}
            </h3>
          ),
          p: ({ children }) => <p className="mb-2.5 leading-relaxed">{children}</p>,
          ul: ({ children }) => <ul className="mb-2.5 list-disc space-y-1 pl-4">{children}</ul>,
          ol: ({ children }) => <ol className="mb-2.5 list-decimal space-y-1 pl-4">{children}</ol>,
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          strong: ({ children }) => (
            <strong className="font-semibold" style={{ color: "var(--ink-primary)" }}>
              {children}
            </strong>
          ),
          blockquote: ({ children }) => (
            <blockquote
              className="mb-3 rounded-xl px-3.5 py-2.5 text-xs"
              style={{
                backgroundColor: "var(--accent-soft)",
                color: "var(--ink-primary)",
                borderLeft: "3px solid var(--accent-strong)",
              }}
            >
              {children}
            </blockquote>
          ),
          table: ({ children }) => (
            <div className="mb-3 overflow-x-auto rounded-xl" style={{ backgroundColor: "var(--bg-elevated)" }}>
              <table className="w-full border-collapse text-left text-[11px] tabular-nums">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead style={{ backgroundColor: "var(--bg-subtle)", color: "var(--ink-primary)" }}>{children}</thead>
          ),
          th: ({ children }) => <th className="px-3 py-2 font-semibold">{children}</th>,
          td: ({ children }) => (
            <td className="px-3 py-2" style={{ borderTop: "1px solid var(--outline-subtle)" }}>
              {children}
            </td>
          ),
          pre: ({ children }) => {
            const rawText = extractNodeText(children).replace(/\n$/, "");
            return (
              <div className="group relative mb-3">
                <pre
                  className="font-mono-code overflow-x-auto rounded-xl p-3 pr-11 text-[11px] leading-relaxed"
                  style={{ backgroundColor: "var(--bg-elevated)", color: "var(--ink-primary)" }}
                >
                  {children}
                </pre>
                <div className="absolute right-2 top-2 z-10">
                  <CodeCopyButton text={rawText} />
                </div>
              </div>
            );
          },
          code: ({ className: codeClass, children }) => {
            const isBlock = Boolean(codeClass);
            if (isBlock) {
              return <code className="font-mono-code">{children}</code>;
            }
            return (
              <code
                className="font-mono-code rounded-md px-1.5 py-0.5 text-[11px]"
                style={{ backgroundColor: "var(--bg-elevated)", color: "var(--accent-strong)" }}
              >
                {children}
              </code>
            );
          },
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="underline decoration-dotted underline-offset-2"
              style={{ color: "var(--accent-strong)" }}
            >
              {children}
            </a>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};
