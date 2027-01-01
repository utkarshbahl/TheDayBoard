"use client";

// Safe structured rich-text renderer: walks stored Tiptap JSON nodes
// and emits React elements for an allowlist only (paragraph, heading,
// lists, bold/italic, http(s)/mailto links). No HTML is ever parsed
// or injected, so a stored note cannot carry markup or scripts.
import type { ReactNode } from "react";
import type { RichTextNode } from "@/lib/data/clubs";
import { cn } from "@/lib/utils";

function safeHref(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function renderText(node: RichTextNode, key: number): ReactNode {
  let out: ReactNode = node.text ?? "";
  for (const mark of node.marks ?? []) {
    if (mark.type === "bold") out = <strong key={key}>{out}</strong>;
    else if (mark.type === "italic") out = <em key={key}>{out}</em>;
    else if (mark.type === "link") {
      const href = safeHref(mark.attrs?.href);
      if (href) {
        out = (
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-bold text-cobalt-cta underline"
          >
            {out}
          </a>
        );
      }
    }
  }
  return out;
}

function renderChildren(node: RichTextNode): ReactNode {
  return (node.content ?? []).map((child, index) => renderNode(child, index));
}

function renderNode(node: RichTextNode, key: number): ReactNode {
  switch (node.type) {
    case "doc":
      return <div key={key}>{renderChildren(node)}</div>;
    case "paragraph":
      return (
        <p key={key} className="[&:not(:first-child)]:mt-2">
          {renderChildren(node)}
        </p>
      );
    case "heading":
      return (
        <p key={key} className="font-extrabold text-cobalt-text [&:not(:first-child)]:mt-3">
          {renderChildren(node)}
        </p>
      );
    case "bulletList":
      return (
        <ul key={key} className="mt-2 list-disc space-y-1 pl-5">
          {renderChildren(node)}
        </ul>
      );
    case "orderedList":
      return (
        <ol key={key} className="mt-2 list-decimal space-y-1 pl-5">
          {renderChildren(node)}
        </ol>
      );
    case "listItem":
      return <li key={key}>{renderChildren(node)}</li>;
    case "hardBreak":
      return <br key={key} />;
    case "text":
      return renderText(node, key);
    default:
      // Unknown node: render its children as plain content, drop the wrapper.
      return node.content ? <span key={key}>{renderChildren(node)}</span> : null;
  }
}

export function RichTextView({ doc, className }: { doc: RichTextNode; className?: string }) {
  return (
    <div className={cn("text-sm leading-[var(--leading-copy)] text-cobalt-muted", className)}>
      {renderChildren(doc)}
    </div>
  );
}
