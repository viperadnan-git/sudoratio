// Filter chips: All + each preset. Scrolls sideways on phones, wraps from md up.

import { useNavigate } from "@tanstack/react-router";
import { ChipStrip, NewChip, PresetChip } from "@/components/preset-chip";
import { useActivePreset } from "@/hooks/use-active-preset";
import { rememberPreset } from "@/lib/last-preset";
import { usePresets } from "@/lib/queries";

/** Not a possible preset id: those are made of letters, digits and dashes. */
const ALL = "*";

export function PresetChipStrip({ onCreate }: { onCreate: () => void }) {
  const navigate = useNavigate({ from: "/" });
  const activeId = useActivePreset();
  const { data: presets } = usePresets();

  return (
    <ChipStrip
      value={activeId ?? ALL}
      onValueChange={(value) => {
        const preset = value === ALL ? undefined : value;
        rememberPreset(preset);
        navigate({
          search: (s) => ({ ...s, preset }),
          replace: true,
          resetScroll: false,
        });
      }}
      aria-label="Filter by preset"
    >
      <PresetChip
        value={ALL}
        active={!activeId}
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
