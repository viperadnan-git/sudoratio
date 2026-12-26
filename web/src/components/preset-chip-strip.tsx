// Filter chips: All + each preset. Scrolls sideways on phones, wraps from md up.

import { useNavigate } from "@tanstack/react-router";
import { ChipStrip, NewChip, PresetChip } from "@/components/preset-chip";
import { useActivePreset } from "@/hooks/use-active-preset";
import { usePresets } from "@/lib/queries";

export function PresetChipStrip({ onCreate }: { onCreate: () => void }) {
  const navigate = useNavigate({ from: "/" });
  const activeId = useActivePreset();
  const { data: presets } = usePresets();

  return (
    <ChipStrip
      value={activeId}
      onValueChange={(preset) =>
        navigate({
          search: (s) => ({ ...s, preset }),
          replace: true,
          resetScroll: false,
        })
      }
      aria-label="Filter by preset"
    >
      <PresetChip
        value="all"
        active={activeId === "all"}
        label="All"
        count={(presets ?? []).reduce(
          (sum, p) => sum + p.rollup.torrent_count,
          0,
        )}
      />
      {(presets ?? []).map((p) => (
        <PresetChip
          key={p.id}
          value={p.id}
          active={activeId === p.id}
          color={p.color}
          label={p.name}
          count={p.rollup.torrent_count}
        />
      ))}
      <NewChip onClick={onCreate} />
    </ChipStrip>
  );
}
