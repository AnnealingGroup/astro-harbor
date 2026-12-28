import React, { useState } from "react";
import { IconCheck, IconCopy } from "../icons/Icons";
import { Tooltip } from "./Controls";

function fallbackCopy(text: string): void {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand("copy");
  } finally {
    document.body.removeChild(ta);
  }
}

export const CodeCopyButton: React.FC<{
  text: string;
  label?: string;
  className?: string;
}> = ({ text, label = "复制代码", className = "" }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopy(text);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      fallbackCopy(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <Tooltip label={copied ? "已复制" : label}>
      <button
        type="button"
        aria-label={copied ? "已复制" : label}
        onClick={handleCopy}
        className={`interactive-btn flex h-7 w-7 items-center justify-center rounded-full backdrop-blur-md ${className}`}
        style={{
          backgroundColor: copied ? "var(--accent-soft)" : "var(--bg-surface)",
          color: copied ? "var(--accent-strong)" : "var(--ink-secondary)",
          boxShadow: "var(--shadow-soft)",
        }}
      >
        {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
      </button>
    </Tooltip>
  );
};
