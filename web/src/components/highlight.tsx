import { splitMatches } from "@/lib/highlight";

/** Marks the words of `search` in `text`. */
export function Highlight({ text, search }: { text: string; search: string }) {
  return splitMatches(text, search).map((part, i) =>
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
