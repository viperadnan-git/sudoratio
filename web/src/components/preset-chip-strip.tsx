// Filter chips: All + each preset. Scrolls sideways on phones, wraps from md up.

import { ChipStrip, NewChip, PresetChip } from "@/components/preset-chip";
import { usePresetSelection } from "@/lib/preset-context";
import { usePresets } from "@/lib/queries";
import type { Preset } from "@/lib/types";

export function PresetChipStrip({
  totals,
  onCreate,
}: {
  /** Optional torrent count per preset id (key "all" → grand total). */
  totals?: Record<string, number>;
  onCreate?: () => void;
}) {
  const { activeId, setActive } = usePresetSelection();
  const { data: presets } = usePresets();

  return (
    <ChipStrip
      value={activeId}
      onValueChange={setActive}
      aria-label="Filter by preset"
    >
      <PresetChip
        value="all"
        active={activeId === "all"}
        label="All"
        count={totals?.all}
      />
      {(presets ?? []).map((p: Preset) => (
        <PresetChip
          key={p.id}
          value={p.id}
          active={activeId === p.id}
          color={p.color}
          label={p.name}
          count={totals?.[p.id]}
        />
      ))}
      {onCreate && <NewChip onClick={onCreate} />}
    </ChipStrip>
  );
}
