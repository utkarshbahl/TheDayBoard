"use client";

// Central rich-text editor (Tiptap + StarterKit): bold / italic /
// bullet & ordered lists / link. Value in and out is structured
// Tiptap JSON (RichTextNode), never HTML — pair with RichTextView
// for safe display. Cobalt tokens, flat controls, no gradient/glow.
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Bold, Italic, Link2, List, ListOrdered } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { RichTextNode } from "@/lib/data/clubs";
import { cn } from "@/lib/utils";

const EMPTY_DOC: RichTextNode = { type: "doc", content: [{ type: "paragraph" }] };

function normalizeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(candidate);
    return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function RichTextEditor({
  value,
  onChange,
  ariaLabel,
  disabled,
}: {
  value: RichTextNode | null;
  onChange: (doc: RichTextNode) => void;
  ariaLabel: string;
  disabled?: boolean;
}) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkHref, setLinkHref] = useState("");
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const editor = useEditor({
    extensions: [StarterKit.configure({ link: { openOnClick: false } })],
    content: value ?? EMPTY_DOC,
    editable: !disabled,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        "aria-label": ariaLabel,
        class:
          "min-h-32 px-4 py-3 text-sm leading-[var(--leading-copy)] text-cobalt-text outline-none [&_p:not(:first-child)]:mt-2 [&_ul]:mt-2 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5 [&_ol]:mt-2 [&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-5 [&_a]:font-bold [&_a]:text-cobalt-cta [&_a]:underline",
      },
    },
    onUpdate: ({ editor: instance }) => onChangeRef.current(instance.getJSON() as RichTextNode),
  });

  // Sync when the caller swaps the document (e.g. another club picked);
  // the JSON compare keeps our own onUpdate echoes from resetting it.
  useEffect(() => {
    if (!editor) return;
    const next = value ?? EMPTY_DOC;
    if (JSON.stringify(editor.getJSON()) !== JSON.stringify(next)) {
      editor.commands.setContent(next, { emitUpdate: false });
    }
  }, [editor, value]);

  useEffect(() => {
    editor?.setEditable(!disabled);
  }, [editor, disabled]);

  const active = useEditorState({
    editor,
    selector: ({ editor: instance }) =>
      instance
        ? {
            bold: instance.isActive("bold"),
            italic: instance.isActive("italic"),
            bulletList: instance.isActive("bulletList"),
            orderedList: instance.isActive("orderedList"),
            link: instance.isActive("link"),
          }
        : null,
  });

  if (!editor) {
    return (
      <div className="min-h-32 rounded-[var(--radius)] border border-border bg-cobalt-inner px-4 py-3 text-sm text-cobalt-muted shadow-depth-inner">
        Loading editor...
      </div>
    );
  }

  const tools = [
    {
      label: "Bold",
      icon: Bold,
      isActive: active?.bold,
      run: () => editor.chain().focus().toggleBold().run(),
    },
    {
      label: "Italic",
      icon: Italic,
      isActive: active?.italic,
      run: () => editor.chain().focus().toggleItalic().run(),
    },
    {
      label: "Bullet list",
      icon: List,
      isActive: active?.bulletList,
      run: () => editor.chain().focus().toggleBulletList().run(),
    },
    {
      label: "Numbered list",
      icon: ListOrdered,
      isActive: active?.orderedList,
      run: () => editor.chain().focus().toggleOrderedList().run(),
    },
  ] as const;

  const applyLink = () => {
    const href = normalizeHref(linkHref);
    if (!href) return;
    editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    setLinkOpen(false);
    setLinkHref("");
  };

  return (
    <div className="overflow-hidden rounded-[var(--radius)] border border-border bg-cobalt-inner shadow-depth-inner focus-within:border-cobalt-cta">
      <div
        className="flex flex-wrap items-center gap-1.5 border-b border-border px-2.5 py-2"
        role="toolbar"
        aria-label={`${ariaLabel} formatting`}
      >
        {tools.map((tool) => (
          <Button
            key={tool.label}
            type="button"
            size="compact"
            variant={tool.isActive ? "primary" : "secondary"}
            className="h-10 px-3"
            aria-label={tool.label}
            aria-pressed={Boolean(tool.isActive)}
            disabled={disabled}
            onClick={tool.run}
          >
            <tool.icon className="size-4" aria-hidden />
          </Button>
        ))}
        <Button
          type="button"
          size="compact"
          variant={active?.link || linkOpen ? "primary" : "secondary"}
          className="h-10 px-3"
          aria-label="Link"
          aria-pressed={Boolean(active?.link)}
          aria-expanded={linkOpen}
          disabled={disabled}
          onClick={() => {
            setLinkHref((editor.getAttributes("link").href as string | undefined) ?? "");
            setLinkOpen((open) => !open);
          }}
        >
          <Link2 className="size-4" aria-hidden />
        </Button>
      </div>
      {linkOpen ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-2.5 py-2">
          <Input
            type="url"
            value={linkHref}
            onChange={(event) => setLinkHref(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                applyLink();
              }
            }}
            placeholder="https://example.com"
            aria-label="Link address"
            className="min-w-0 flex-1"
          />
          <Button
            type="button"
            size="compact"
            className="h-10"
            disabled={!normalizeHref(linkHref)}
            onClick={applyLink}
          >
            Apply link
          </Button>
          {active?.link ? (
            <Button
              type="button"
              size="compact"
              variant="secondary"
              className="h-10"
              onClick={() => {
                editor.chain().focus().extendMarkRange("link").unsetLink().run();
                setLinkOpen(false);
              }}
            >
              Remove link
            </Button>
          ) : null}
        </div>
      ) : null}
      <EditorContent editor={editor} className={cn(disabled && "opacity-55")} />
    </div>
  );
}
