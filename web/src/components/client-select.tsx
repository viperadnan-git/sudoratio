import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { groupByClient } from "@/lib/clients";
import { useProfiles } from "@/lib/queries";
import { cn } from "@/lib/utils";

/** Stands for what the list can't offer: nothing chosen yet, or a client that is gone. */
const OTHER = "?";

/** A client and its version. */
export function ClientSelect({
  value,
  onChange,
  emptyLabel,
  disabled,
  className,
}: {
  /** `client@version`, null for `emptyLabel`, or undefined for nothing chosen yet. */
  value: string | null | undefined;
  onChange: (id: string | null) => void;
  /** Offers to choose none, under this name. */
  emptyLabel?: string;
  disabled?: boolean;
  className?: string;
}) {
  const { data: profiles } = useProfiles();
  const clients = groupByClient(profiles ?? []);
  const current = clients.find((c) => c.variants.some((v) => v.id === value));
  return (
    <div className={cn("flex min-w-0 gap-2", className)}>
      <NativeSelect
        value={current?.client ?? (value === null ? "" : OTHER)}
        onChange={(e) => {
          const picked = clients.find(
            (c) => c.client === e.currentTarget.value,
          );
          onChange(picked?.variants[0].id ?? null);
        }}
        disabled={disabled}
        className="min-w-0 flex-1"
        aria-label="Client"
      >
        {!current && value !== null && (
          <NativeSelectOption value={OTHER} disabled>
            {value ? `${value} (unavailable)` : "Choose a client"}
          </NativeSelectOption>
        )}
        {emptyLabel && (
          <NativeSelectOption value="">{emptyLabel}</NativeSelectOption>
        )}
        {clients.map(({ client, name }) => (
          <NativeSelectOption key={client} value={client}>
            {name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {current && (
        <NativeSelect
          value={value ?? ""}
          onChange={(e) => onChange(e.currentTarget.value)}
          disabled={disabled}
          className="w-28 shrink-0"
          aria-label="Version"
        >
          {current.variants.map((p) => (
            <NativeSelectOption key={p.id} value={p.id}>
              {p.version}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
    </div>
  );
}
