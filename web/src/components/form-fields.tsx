// Reusable atomic field components, bound to TanStack Form via context.
//
// Each atom calls `useFieldContext<T>()` to get the bound field and renders
// shadcn `<Field>` markup. Used as `<form.AppField name="…"><Atom ... /></form.AppField>`,
// or composed inside `withFieldGroup`/`withForm` render props.

import { Check } from "lucide-react";

import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { InlineEdit } from "@/components/ui/inline-edit";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { useFieldContext } from "@/lib/form-contexts";
import { isHexColor, PRESET_SWATCHES } from "@/lib/preset-colors";
import { useProfiles } from "@/lib/queries";
import { cn } from "@/lib/utils";

/* ───────────────────────────── Helpers ───────────────────────────── */

function useInvalid(field: {
  state: { meta: { isTouched: boolean; isValid: boolean } };
}) {
  return field.state.meta.isTouched && !field.state.meta.isValid;
}

const ROW = "min-h-16 justify-between gap-4 px-4 md:px-5 py-3";

/* ───────────────────────────── Number ────────────────────────────── */

export interface NumRowProps {
  label: string;
  hint?: string;
  min?: number;
  max?: number;
  step?: string;
  inputWidthCls?: string;
}

/** Numeric row: label left, right-aligned input. Empty input becomes 0. */
export function NumberRow({
  label,
  hint,
  min,
  max,
  step,
  inputWidthCls = "w-24",
}: NumRowProps) {
  const field = useFieldContext<number>();
  const isInvalid = useInvalid(field);
  const v = field.state.value;
  return (
    <Field orientation="horizontal" data-invalid={isInvalid} className={ROW}>
      <div className="min-w-0 flex-1">
        <FieldLabel htmlFor={field.name} className="leading-snug">
          {label}
        </FieldLabel>
        {hint && (
          <FieldDescription className="mt-0.5 text-xs">{hint}</FieldDescription>
        )}
        {isInvalid && (
          <FieldError errors={field.state.meta.errors} className="mt-0.5" />
        )}
      </div>
      <Input
        id={field.name}
        name={field.name}
        type="number"
        min={min}
        max={max}
        step={step}
        aria-invalid={isInvalid}
        className={cn("text-right", inputWidthCls)}
        value={Number.isFinite(v) ? v : ""}
        onBlur={field.handleBlur}
        onChange={(e) => {
          const raw = e.currentTarget.value;
          const n = raw === "" ? 0 : Number(raw);
          field.handleChange(Number.isFinite(n) ? n : 0);
        }}
      />
    </Field>
  );
}

/** Variant where empty input means `null` (e.g. engine config "auto" knobs). */
export function NullableNumberRow({
  label,
  hint,
  min,
  max,
  step,
  placeholder = "Auto",
  inputWidthCls = "w-24",
}: NumRowProps & { placeholder?: string }) {
  const field = useFieldContext<number | null>();
  const isInvalid = useInvalid(field);
  const v = field.state.value;
  return (
    <Field orientation="horizontal" data-invalid={isInvalid} className={ROW}>
      <div className="min-w-0 flex-1">
        <FieldLabel htmlFor={field.name} className="leading-snug">
          {label}
        </FieldLabel>
        {hint && (
          <FieldDescription className="mt-0.5 text-xs">{hint}</FieldDescription>
        )}
        {isInvalid && (
          <FieldError errors={field.state.meta.errors} className="mt-0.5" />
        )}
      </div>
      <Input
        id={field.name}
        name={field.name}
        type="number"
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        aria-invalid={isInvalid}
        className={cn("text-right", inputWidthCls)}
        value={v == null ? "" : v}
        onBlur={field.handleBlur}
        onChange={(e) => {
          const raw = e.currentTarget.value;
          if (raw === "") {
            field.handleChange(null);
            return;
          }
          const n = Number(raw);
          field.handleChange(Number.isFinite(n) ? n : 0);
        }}
      />
    </Field>
  );
}

/** Bare number input (no row layout) — used inside Range pairs. */
export function NumberInput({
  min,
  max,
  step,
  className,
  ariaLabel,
}: {
  ariaLabel?: string;
  min?: number;
  max?: number;
  step?: string;
  className?: string;
}) {
  const field = useFieldContext<number>();
  const isInvalid = useInvalid(field);
  const v = field.state.value;
  return (
    <Input
      id={field.name}
      name={field.name}
      type="number"
      min={min}
      max={max}
      step={step}
      aria-label={ariaLabel}
      aria-invalid={isInvalid}
      className={cn("w-20 text-right", className)}
      value={Number.isFinite(v) ? v : ""}
      onBlur={field.handleBlur}
      onChange={(e) => {
        const raw = e.currentTarget.value;
        const n = raw === "" ? 0 : Number(raw);
        field.handleChange(Number.isFinite(n) ? n : 0);
      }}
    />
  );
}

/* ───────────────────────────── Boolean ───────────────────────────── */

export function SwitchRow({ label, hint }: { label: string; hint?: string }) {
  const field = useFieldContext<boolean>();
  return (
    <Field orientation="horizontal" className={ROW}>
      <div className="min-w-0 flex-1">
        <FieldLabel htmlFor={field.name} className="leading-snug">
          {label}
        </FieldLabel>
        {hint && (
          <FieldDescription className="mt-0.5 text-xs">{hint}</FieldDescription>
        )}
      </div>
      <Switch
        id={field.name}
        checked={!!field.state.value}
        onCheckedChange={(v) => field.handleChange(v)}
      />
    </Field>
  );
}

/* ───────────────────────────── Text + InlineEdit ──────────────────── */

export function InlineEditField({
  placeholder,
  startInEditMode,
  ariaLabel,
  className,
  disabled,
}: {
  placeholder?: string;
  startInEditMode?: boolean;
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
}) {
  const field = useFieldContext<string>();
  const isInvalid = useInvalid(field);
  // No shadcn `Field` wrapper here: its default vertical orientation forces
  // `*:w-full` on direct children, which would stretch the InlineEdit beyond
  // its content. We need it to hug the typed text instead.
  return (
    <div data-invalid={isInvalid} className="inline-flex max-w-full flex-col">
      <InlineEdit
        value={field.state.value}
        onChange={(v) => field.handleChange(v)}
        placeholder={placeholder}
        disabled={disabled}
        startInEditMode={startInEditMode}
        ariaLabel={ariaLabel}
        className={className}
      />
      {isInvalid && <FieldError errors={field.state.meta.errors} />}
    </div>
  );
}

/* ───────────────────────────── Color picker ───────────────────────── */

export function ColorPickerField({ disabled }: { disabled?: boolean }) {
  const field = useFieldContext<string>();
  const value = field.state.value;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label="Change preset color"
          className={cn(
            "size-11 shrink-0 rounded-lg transition-transform hover:scale-105",
          )}
          style={{ background: value }}
        />
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={8} className="w-60 gap-3">
        <div className="grid grid-cols-4 justify-items-center gap-2">
          {PRESET_SWATCHES.map((sw) => {
            const active = value.toLowerCase() === sw.hex;
            return (
              <button
                key={sw.hex}
                type="button"
                aria-label={sw.label}
                aria-pressed={active}
                onClick={() => field.handleChange(sw.hex)}
                className={cn(
                  "relative inline-flex size-10 items-center justify-center rounded-lg transition-transform hover:scale-105",
                )}
                style={{ background: sw.hex }}
              >
                {active && <Check className="size-5 text-white drop-shadow" />}
              </button>
            );
          })}
          <NativeColorTile
            value={value}
            onChange={(v) => field.handleChange(v)}
          />
        </div>
        <div className="border-t pt-3">
          <FieldLabel
            htmlFor="preset-color-hex"
            className="mb-1.5 text-xs text-muted-foreground"
          >
            Hex colour
          </FieldLabel>
          <Input
            id="preset-color-hex"
            value={value}
            onChange={(e) => field.handleChange(e.currentTarget.value)}
            placeholder="#7c3aed"
            aria-invalid={!isHexColor(value)}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}

function NativeColorTile({
  value,
  onChange,
}: {
  value: string;
  onChange: (hex: string) => void;
}) {
  const seed = isHexColor(value) ? value : "#ffffff";
  const inPalette = PRESET_SWATCHES.some((s) => s.hex === value.toLowerCase());
  const showPreviewFill = !inPalette && isHexColor(value);
  return (
    <label
      title="Custom color"
      aria-label="Custom color (native picker)"
      className={cn(
        "relative inline-flex size-10 items-center justify-center overflow-hidden rounded-lg transition-transform hover:scale-105",
      )}
      style={
        showPreviewFill
          ? { background: value }
          : {
              background:
                "conic-gradient(from 180deg, #f43f5e, #f59e0b, #84cc16, #10b981, #0ea5e9, #7c3aed, #ec4899, #f43f5e)",
            }
      }
    >
      {showPreviewFill ? (
        <Check className="size-5 text-white drop-shadow" />
      ) : (
        <span aria-hidden="true" className="size-4 rounded-full bg-popover" />
      )}
      <input
        type="color"
        value={seed}
        onChange={(e) => onChange(e.currentTarget.value.toLowerCase())}
        className="absolute inset-0 size-full cursor-pointer opacity-0"
        aria-label="Pick custom color"
      />
    </label>
  );
}

/* ───────────────────────── Client profile picker ──────────────────── */

export function ClientProfileField() {
  const field = useFieldContext<string | null>();
  const value = field.state.value;
  const { data: profiles } = useProfiles();
  const list = profiles ?? [];

  const byClient = new Map<string, typeof list>();
  for (const p of list) {
    const arr = byClient.get(p.client) ?? [];
    arr.push(p);
    byClient.set(p.client, arr);
  }
  for (const [, arr] of byClient) {
    arr.sort((a, b) =>
      (b.version || b.id).localeCompare(a.version || a.id, undefined, {
        numeric: true,
        sensitivity: "base",
      }),
    );
  }
  const clientNames = Array.from(byClient.keys()).sort((a, b) =>
    a.localeCompare(b),
  );

  const selected = value ? list.find((p) => p.id === value) : null;
  const selectedClient = selected?.client ?? "";
  const variantsForSelected = selectedClient
    ? (byClient.get(selectedClient) ?? [])
    : [];

  const defaultActive = list.find((p) => p.active);
  const defaultLabel = defaultActive
    ? `Active client (${defaultActive.client} ${defaultActive.version})`
    : "Active client";

  const onClientChange = (client: string) => {
    if (!client) {
      field.handleChange(null);
      return;
    }
    const first = byClient.get(client)?.[0];
    if (first) field.handleChange(first.id);
  };

  return (
    <div className="flex flex-col gap-3 px-4 md:px-5 py-4 md:flex-row md:items-center md:justify-between">
      <div className="min-w-0 flex-1">
        <div className="font-medium">Client</div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Sets the peer ID, key and headers sent to trackers
        </p>
      </div>
      <div className="flex min-w-0 gap-2">
        <NativeSelect
          value={value === null ? "" : selectedClient}
          onChange={(e) => onClientChange(e.currentTarget.value)}
          className="flex-1 md:w-56 md:flex-none"
          aria-label="Client"
        >
          <option value="">{defaultLabel}</option>
          {clientNames.map((client) => (
            <option key={client} value={client}>
              {client}
            </option>
          ))}
        </NativeSelect>
        {selectedClient && (
          <NativeSelect
            value={value ?? ""}
            onChange={(e) => field.handleChange(e.currentTarget.value)}
            className="w-28"
            aria-label="Version"
          >
            {variantsForSelected.map((p) => (
              <option key={p.id} value={p.id}>
                {p.version || p.id}
              </option>
            ))}
          </NativeSelect>
        )}
      </div>
    </div>
  );
}
