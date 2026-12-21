// Reusable atomic field components, bound to TanStack Form via context.
//
// Each atom calls `useFieldContext<T>()` to get the bound field and renders
// shadcn `<Field>` markup. Used as `<form.AppField name="…"><Atom ... /></form.AppField>`,
// or composed inside `withFieldGroup`/`withForm` render props.

import { Check } from "lucide-react";

import { CardDescription, CardTitle } from "@/components/ui/card";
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
import { clientLabel, groupByClient } from "@/lib/clients";
import { useFieldContext } from "@/lib/form-contexts";
import { isHexColor, PRESET_SWATCHES } from "@/lib/preset-colors";
import {
  formatProxy,
  hasLogin,
  PROXY_TYPES,
  type Proxy as ProxyParts,
  parseProxy,
  withAddress,
} from "@/lib/proxy";
import { useProfiles } from "@/lib/queries";
import { cn } from "@/lib/utils";

/* ───────────────────────────── Helpers ───────────────────────────── */

function useInvalid(field: {
  state: { meta: { isTouched: boolean; isValid: boolean } };
}) {
  return field.state.meta.isTouched && !field.state.meta.isValid;
}

function FieldRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  const field = useFieldContext<unknown>();
  const isInvalid = useInvalid(field);
  return (
    <Field
      orientation="horizontal"
      data-invalid={isInvalid}
      className="min-h-16 justify-between gap-4 px-4 md:px-5 py-3"
    >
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
      {children}
    </Field>
  );
}

/* ───────────────────────────── Number ────────────────────────────── */

interface NumberInputProps {
  ariaLabel?: string;
  min?: number;
  max?: number;
  step?: string;
  placeholder?: string;
  className?: string;
  /** What an empty input means. NaN fails validation, so it can't be saved. */
  empty?: number | null;
}

/** Bare number input (no row layout) — used inside Range pairs. */
export function NumberInput({
  ariaLabel,
  className,
  empty = Number.NaN,
  ...props
}: NumberInputProps) {
  const field = useFieldContext<number | null>();
  const v = field.state.value;
  return (
    <Input
      id={field.name}
      name={field.name}
      type="number"
      autoComplete="off"
      aria-label={ariaLabel}
      aria-invalid={useInvalid(field)}
      className={cn("w-20 text-right", className)}
      value={v !== null && Number.isFinite(v) ? v : ""}
      onBlur={field.handleBlur}
      onChange={(e) => {
        const raw = e.currentTarget.value;
        field.handleChange(raw === "" ? empty : Number(raw));
      }}
      {...props}
    />
  );
}

interface NumberRowProps
  extends Pick<NumberInputProps, "min" | "max" | "step"> {
  label: string;
  hint?: string;
}

/** Numeric row: label left, right-aligned input. */
export function NumberRow({ label, hint, ...input }: NumberRowProps) {
  return (
    <FieldRow label={label} hint={hint}>
      <NumberInput {...input} className="w-24" />
    </FieldRow>
  );
}

/** Variant where empty input means `null` (e.g. engine config "auto" knobs). */
export function NullableNumberRow({ label, hint, ...input }: NumberRowProps) {
  return (
    <FieldRow label={label} hint={hint}>
      <NumberInput
        {...input}
        className="w-24"
        empty={null}
        placeholder="Auto"
      />
    </FieldRow>
  );
}

/* ───────────────────────────── Boolean ───────────────────────────── */

export function SwitchRow({ label, hint }: { label: string; hint?: string }) {
  const field = useFieldContext<boolean>();
  return (
    <FieldRow label={label} hint={hint}>
      <Switch
        id={field.name}
        checked={!!field.state.value}
        onCheckedChange={(v) => field.handleChange(v)}
      />
    </FieldRow>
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
          aria-label="Change preset colour"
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
      title="Custom colour"
      aria-label="Custom colour"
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
        aria-label="Pick a custom colour"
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

  const clients = groupByClient(list);

  const selected = value ? list.find((p) => p.id === value) : null;
  const selectedClient = selected?.client ?? "";
  const variantsOf = (client: string) =>
    clients.find((c) => c.client === client)?.variants ?? [];

  const defaultActive = list.find((p) => p.active);
  const defaultLabel = defaultActive
    ? `Active client (${clientLabel(defaultActive)})`
    : "Active client";

  const onClientChange = (client: string) => {
    if (!client) {
      field.handleChange(null);
      return;
    }
    const first = variantsOf(client)[0];
    if (first) field.handleChange(first.id);
  };

  return (
    <div className="flex flex-col gap-3 px-4 py-5 md:flex-row md:px-5 md:items-center md:justify-between">
      <div className="min-w-0 flex-1">
        <CardTitle>Client</CardTitle>
        <CardDescription className="mt-1">
          What trackers see: the peer ID, key and headers.
        </CardDescription>
      </div>
      <div className="flex min-w-0 gap-2">
        <NativeSelect
          value={value === null ? "" : selectedClient}
          onChange={(e) => onClientChange(e.currentTarget.value)}
          className="flex-1 md:w-72 md:flex-none"
          aria-label="Client"
        >
          <option value="">{defaultLabel}</option>
          {clients.map(({ client, name }) => (
            <option key={client} value={client}>
              {name}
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
            {variantsOf(selectedClient).map((p) => (
              <option key={p.id} value={p.id}>
                {p.version}
              </option>
            ))}
          </NativeSelect>
        )}
      </div>
    </div>
  );
}

export function ProxyField() {
  const field = useFieldContext<string | null>();
  const proxy = parseProxy(field.state.value);
  const { isValid, isBlurred, errors } = field.state.meta;
  // Choosing a type leaves the address empty; that is no mistake yet.
  const isInvalid = !isValid && (isBlurred || !!proxy.address);
  const set = (p: ProxyParts) => field.handleChange(formatProxy(p));
  const id = (part: string) => `${field.name}-${part}`;

  return (
    <div className="px-4 py-5 md:px-5">
      <CardTitle>Proxy</CardTitle>
      <CardDescription className="mt-1">
        {proxy.scheme
          ? "Trackers see the proxy’s address. Connections to peers are off, so they can’t see yours."
          : "Hides this server’s address from trackers."}
      </CardDescription>
      <div className="mt-4 grid grid-cols-2 gap-4 md:grid-cols-[11rem_minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <Field className="col-span-2 gap-1.5 md:col-span-1">
          <FieldLabel htmlFor={id("type")}>Type</FieldLabel>
          <NativeSelect
            id={id("type")}
            value={proxy.scheme}
            onChange={(e) => set({ ...proxy, scheme: e.currentTarget.value })}
          >
            <option value="">No proxy</option>
            {PROXY_TYPES.filter(
              (t) => !t.local || t.scheme === proxy.scheme,
            ).map((t) => (
              <option key={t.scheme} value={t.scheme}>
                {t.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field
          data-invalid={isInvalid}
          className="col-span-2 gap-1.5 md:not-last:col-span-1 md:last:col-span-3"
        >
          <FieldLabel htmlFor={id("address")}>Address or URL</FieldLabel>
          <Input
            id={id("address")}
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={
              proxy.scheme ? "host:1080" : "host:1080, or paste a proxy URL"
            }
            aria-invalid={isInvalid}
            aria-describedby={isInvalid ? id("error") : undefined}
            value={proxy.address}
            onBlur={field.handleBlur}
            onChange={(e) => set(withAddress(proxy, e.currentTarget.value))}
          />
          {isInvalid && <FieldError id={id("error")} errors={errors} />}
        </Field>
        {proxy.scheme && hasLogin(proxy.scheme) && (
          <>
            <Field className="gap-1.5">
              <FieldLabel htmlFor={id("user")}>Username</FieldLabel>
              <Input
                id={id("user")}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Optional"
                value={proxy.user}
                onChange={(e) => set({ ...proxy, user: e.currentTarget.value })}
              />
            </Field>
            <Field className="gap-1.5">
              <FieldLabel htmlFor={id("password")}>Password</FieldLabel>
              <Input
                id={id("password")}
                type="password"
                autoComplete="new-password"
                placeholder="Optional"
                value={proxy.password}
                onChange={(e) =>
                  set({ ...proxy, password: e.currentTarget.value })
                }
              />
            </Field>
          </>
        )}
      </div>
    </div>
  );
}
