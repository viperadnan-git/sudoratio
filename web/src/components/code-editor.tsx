import { useEffect, useEffectEvent, useRef } from "react";
import "prism-code-editor/languages/toml";
import "prism-code-editor/layout.css";
import "prism-code-editor/prism/languages/toml";
import { createEditor, type PrismEditor } from "prism-code-editor";
import {
  defaultKeymap,
  editHistory,
  editorCommands,
  setIgnoreTab,
} from "prism-code-editor/commands";
import { highlightBracketPairs } from "prism-code-editor/highlight-brackets";
import { matchBrackets } from "prism-code-editor/match-brackets";
import { cn } from "@/lib/utils";

// Tab leaves the editor, so keyboard users don't get stuck in it. Mod+] and Mod+[ indent.
setIgnoreTab(true);

/** TOML source with highlighting; read-only without `onChange`. */
export function CodeEditor({
  value,
  onChange,
  className,
  id,
  "aria-label": label,
  "aria-describedby": describedBy,
  "aria-invalid": invalid = false,
}: {
  value: string;
  onChange?: (value: string) => void;
  className?: string;
  id?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<PrismEditor>(null);
  const readOnly = !onChange;
  const changed = useEffectEvent((next: string) => {
    if (next !== value) onChange?.(next);
  });

  useEffect(() => {
    const e = createEditor(
      host.current,
      { language: "toml", wordWrap: true },
      matchBrackets(false),
      highlightBracketPairs(),
      editorCommands(defaultKeymap),
      editHistory(),
    );
    // After the first render, which would report an empty value.
    e.on("update", (next) => changed(next));
    editor.current = e;
    return () => e.remove();
  }, []);

  useEffect(() => {
    const e = editor.current;
    if (e && (e.value !== value || e.options.readOnly !== readOnly))
      e.setOptions({ value, readOnly });
  }, [value, readOnly]);

  useEffect(() => {
    const el = editor.current?.textarea;
    if (!el) return;
    el.id = id ?? "";
    el.ariaLabel = label ?? null;
    el.ariaInvalid = String(invalid);
    if (describedBy) el.setAttribute("aria-describedby", describedBy);
    else el.removeAttribute("aria-describedby");
  }, [id, label, describedBy, invalid]);

  return (
    <div
      ref={host}
      data-vaul-no-drag
      className={cn("code-editor overflow-hidden rounded-2xl", className)}
    />
  );
}
