import { NativeSelect } from "@/components/ui/native-select";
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
  className,
}: {
  /** `client@version`, null for `emptyLabel`, or undefined for nothing chosen yet. */
  value: string | null | undefined;
  onChange: (id: string | null) => void;
  /** Offers to choose none, under this name. */
  emptyLabel?: string;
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
        className="min-w-0 flex-1"
        aria-label="Client"
      >
        {!current && value !== null && (
          <option value={OTHER} disabled>
            {value ? `${value} (unavailable)` : "Choose a client"}
          </option>
        )}
        {emptyLabel && <option value="">{emptyLabel}</option>}
        {clients.map(({ client, name }) => (
          <option key={client} value={client}>
            {name}
          </option>
        ))}
      </NativeSelect>
      {current && (
        <NativeSelect
          value={value ?? ""}
          onChange={(e) => onChange(e.currentTarget.value)}
          className="w-28 shrink-0"
          aria-label="Version"
        >
          {current.variants.map((p) => (
            <option key={p.id} value={p.id}>
              {p.version}
            </option>
          ))}
        </NativeSelect>
      )}
    </div>
  );
}
