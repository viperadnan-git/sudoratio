import { createContext, useContext } from "react";
import { splitMatches } from "@/lib/highlight";

/** What to mark. A context, so typing redraws the names and not the memoised rows around them. */
export const HighlightContext = createContext("");

/** Marks the searched words in `text`. */
export function Highlight({ text }: { text: string }) {
  return splitMatches(text, useContext(HighlightContext)).map((part, i) =>
    i % 2 ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: parts have no state and no other identity
      <mark key={i} className="rounded-xs bg-success/30 text-inherit">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}
