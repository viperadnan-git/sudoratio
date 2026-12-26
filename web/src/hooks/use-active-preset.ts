import { useSearch } from "@tanstack/react-router";
import { lastPreset } from "@/lib/last-preset";
import { usePresets } from "@/lib/queries";

/**
 * The preset the torrents page shows, or last showed: "all", or an id that still exists.
 * Not the one open in Settings, which has its own `preset` in the URL.
 */
export function useActivePreset(): string {
  const onPage = useSearch({
    from: "/_authed/",
    shouldThrow: false,
    select: (s) => s.preset,
  });
  const preset = onPage ?? lastPreset();
  const { data: presets } = usePresets();
  const gone = presets && !presets.some((p) => p.id === preset);
  return gone ? "all" : preset;
}
