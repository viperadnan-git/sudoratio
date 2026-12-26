import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Check, Cog, Copy, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { CollapsibleSection } from "@/components/collapsible-section";
import type { DiffListItem } from "@/components/diff-list";
import { UnsavedGuard } from "@/components/discard-dialog";
import { ExistingTorrentsChoice } from "@/components/existing-torrents-choice";
import { PageHeader } from "@/components/page-header";
import {
  ChipStrip,
  NewChip,
  PresetChip,
  PresetIcon,
} from "@/components/preset-chip";
import { PresetDeleteDialog } from "@/components/preset-delete-dialog";
import { PresetPolicyFields, Section } from "@/components/preset-policy-fields";
import { SaveBar } from "@/components/save-bar";
import { SaveConfirmDialog } from "@/components/save-confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardRows } from "@/components/ui/card";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import { errorMessage } from "@/lib/api";
import {
  checkApiUrl,
  getApiUrl,
  parseApiUrl,
  switchApiUrl,
} from "@/lib/api-url";
import {
  clientSwitch,
  defaultClientSwitch,
  effectiveClient,
  labelOf,
} from "@/lib/clients";
import { useAppForm } from "@/lib/form-hook";
import { PRESET_SWATCHES } from "@/lib/preset-colors";
import { describeProxy } from "@/lib/proxy";
import {
  configQuery,
  fetchConfigDefaults,
  fetchPresetDefaults,
  presetsQuery,
  useCheckConnectivity,
  useConfig,
  useCreatePreset,
  usePresets,
  useProfiles,
  useUpdateConfig,
  useUpdatePreset,
} from "@/lib/queries";
import {
  type ConfigBody,
  type ConfigUpdate,
  configBodySchema,
  DEFAULT_POLICY,
  type PresetForm,
  type PresetPolicy,
  presetFormSchema,
} from "@/lib/schemas";
import type {
  ClientProfileSummary,
  ConnectivityFamily,
  Preset,
} from "@/lib/types";

const searchSchema = z.object({
  preset: z.string().optional().catch(undefined),
  new: z.literal("1").optional().catch(undefined),
  clone: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/_authed/config")({
  validateSearch: searchSchema,
  // Forms open at full height instead of growing out of a "Loading" line.
  loader: ({ context: { queryClient } }) =>
    Promise.all([
      queryClient.ensureQueryData(configQuery),
      queryClient.ensureQueryData(presetsQuery),
    ]).catch(() => {}),
  component: ConfigPage,
});

type Tab =
  | { kind: "engine" }
  | { kind: "preset"; id: string }
  | { kind: "draft"; cloneFrom?: string };

function ConfigPage() {
  const navigate = useNavigate({ from: "/config" });
  const search = Route.useSearch();
  const { data: presets } = usePresets();
  const [deletePreset, setDeletePreset] = useState<Preset | null>(null);

  const tab: Tab = useMemo(() => {
    if (search.clone) return { kind: "draft", cloneFrom: search.clone };
    if (search.new === "1") return { kind: "draft" };
    if (search.preset) return { kind: "preset", id: search.preset };
    return { kind: "engine" };
  }, [search]);

  // If a deleted preset was active, fall back to engine.
  useEffect(() => {
    if (tab.kind === "preset" && presets) {
      if (!presets.some((p) => p.id === tab.id)) {
        navigate({ search: () => ({}) });
      }
    }
  }, [presets, tab, navigate]);

  /** `leaving` skips the unsaved-changes check: the form is left on purpose. */
  const setTab = (next: Tab, leaving = false) => {
    navigate({
      ignoreBlocker: leaving,
      search: () => {
        if (next.kind === "engine") return {};
        if (next.kind === "draft") {
          return next.cloneFrom ? { clone: next.cloneFrom } : { new: "1" };
        }
        return { preset: next.id };
      },
    });
  };

  const sections = [
    {
      key: "engine",
      label: "Engine",
      active: tab.kind === "engine",
      search: {},
      icon: <Cog aria-hidden="true" />,
    },
    ...(presets ?? []).map((p) => ({
      key: p.id,
      label: p.name,
      active: tab.kind === "preset" && tab.id === p.id,
      search: { preset: p.id },
      icon: <PresetIcon color={p.color} />,
    })),
  ];

  return (
    <>
      <PageHeader
        title="Settings"
        description="Saved changes apply right away, without a restart."
      />

      <ChipStrip
        className="mb-4 lg:hidden"
        aria-label="Settings sections"
        value={sections.find((s) => s.active)?.key ?? "new"}
        onValueChange={(key) =>
          navigate({
            search: sections.find((s) => s.key === key)?.search ?? {},
          })
        }
      >
        {sections.map(({ key, active, label, icon }) => (
          <PresetChip
            key={key}
            value={key}
            active={active}
            label={label}
            icon={icon}
          />
        ))}
        {tab.kind === "draft" ? (
          <PresetChip value="new" active label="New preset" />
        ) : (
          <NewChip onClick={() => setTab({ kind: "draft" })} />
        )}
      </ChipStrip>

      <div className="items-start gap-6 lg:grid lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav
          aria-label="Settings sections"
          className="sticky top-24 hidden flex-col gap-1 lg:flex"
        >
          {sections.map(({ key, ...section }) => (
            <Fragment key={key}>
              <SectionLink {...section} />
              {key === "engine" && (
                <h2 className="mt-4 mb-1 px-4 text-sm text-muted-foreground">
                  Presets
                </h2>
              )}
            </Fragment>
          ))}
          <SectionLink
            label="New preset"
            active={tab.kind === "draft"}
            search={{ new: "1" }}
            icon={<Plus aria-hidden="true" />}
          />
        </nav>

        <div className="min-w-0">
          {tab.kind === "engine" && <EnginePanel />}
          {tab.kind === "preset" && (
            <PresetEditor
              key={`edit:${tab.id}`}
              mode={{ kind: "edit", id: tab.id }}
              onDelete={() => {
                const p = (presets ?? []).find((x) => x.id === tab.id);
                if (p) setDeletePreset(p);
              }}
              onClone={() => setTab({ kind: "draft", cloneFrom: tab.id })}
            />
          )}
          {tab.kind === "draft" && (
            <PresetEditor
              key={tab.cloneFrom ? `clone:${tab.cloneFrom}` : "draft"}
              mode={{ kind: "draft", cloneFrom: tab.cloneFrom }}
              onCancel={() => setTab({ kind: "engine" }, true)}
              onCreated={(id) => setTab({ kind: "preset", id }, true)}
            />
          )}
        </div>
      </div>

      <PresetDeleteDialog
        open={!!deletePreset}
        onOpenChange={(v) => !v && setDeletePreset(null)}
        preset={deletePreset}
      />
    </>
  );
}

function SectionLink({
  label,
  active,
  search,
  icon,
}: {
  label: string;
  active: boolean;
  search: z.infer<typeof searchSchema>;
  icon: React.ReactNode;
}) {
  return (
    <Button
      asChild
      variant={active ? "secondary" : "ghost"}
      className="h-11 justify-start gap-3 px-4"
    >
      <Link to="/config" search={search} activeOptions={{ exact: true }}>
        <span className="grid size-5 shrink-0 place-items-center [&_svg]:size-5!">
          {icon}
        </span>
        <span className="truncate">{label}</span>
      </Link>
    </Button>
  );
}

/* ───────────────────────── PRESET EDITOR (edit + draft) ───────────────────────── */

type EditorMode =
  { kind: "edit"; id: string } | { kind: "draft"; cloneFrom?: string };

function defaultsForMode(
  preset: Preset | null,
  clone: Preset | null,
): PresetForm {
  if (preset) {
    return { name: preset.name, color: preset.color, policy: preset.policy };
  }
  if (clone) {
    return {
      name: `${clone.name} copy`,
      color: clone.color,
      policy: clone.policy,
    };
  }
  return { name: "", color: PRESET_SWATCHES[1].hex, policy: DEFAULT_POLICY };
}

interface PresetEditorProps {
  mode: EditorMode;
  /** Drafts only. */
  onCancel?: () => void;
  onDelete?: () => void;
  onClone?: () => void;
  onCreated?: (id: string) => void;
}

// Shell + form, like EnginePanel: the form takes its initial values once, when it mounts.
function PresetEditor(props: PresetEditorProps) {
  const { mode } = props;
  const { data: presets } = usePresets();
  const find = (id?: string) => presets?.find((p) => p.id === id) ?? null;
  const preset = mode.kind === "edit" ? find(mode.id) : null;
  const cloneSource = mode.kind === "draft" ? find(mode.cloneFrom) : null;
  const waiting = mode.kind === "edit" ? !preset : !!mode.cloneFrom && !presets;
  if (waiting) {
    return <p className="py-6 text-muted-foreground">Loading preset…</p>;
  }
  return (
    <PresetEditorForm {...props} preset={preset} cloneSource={cloneSource} />
  );
}

function PresetEditorForm({
  mode,
  preset,
  cloneSource,
  onCancel,
  onDelete,
  onClone,
  onCreated,
}: PresetEditorProps & { preset: Preset | null; cloneSource: Preset | null }) {
  const updateMut = useUpdatePreset();
  const createMut = useCreatePreset();
  const qc = useQueryClient();
  const [resetting, setResetting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [keepClients, setKeepClients] = useState(false);
  const { data: profiles } = useProfiles();
  const clientChange = (policy: PresetPolicy) =>
    preset &&
    clientSwitch(
      effectiveClient(preset, profiles),
      effectiveClient({ ...preset, policy }, profiles),
      [preset],
    );
  const isDraft = mode.kind === "draft";
  const busy = updateMut.isPending || createMut.isPending || resetting;

  const form = useAppForm({
    defaultValues: defaultsForMode(preset, cloneSource),
    validators: { onChange: presetFormSchema },
    onSubmit: async ({ value }) => {
      if (isDraft) {
        try {
          const created = await createMut.mutateAsync(value);
          toast.success(`Preset “${created.name}” created`);
          onCreated?.(created.id);
        } catch (e) {
          toast.error(errorMessage(e, "Could not create the preset"));
        }
        return;
      }
      if (!preset) return;
      try {
        const saved = await updateMut.mutateAsync({
          id: preset.id,
          patch: {
            name: value.name !== preset.name ? value.name : undefined,
            color:
              value.color.toLowerCase() !== preset.color.toLowerCase()
                ? value.color
                : undefined,
            policy:
              JSON.stringify(value.policy) !== JSON.stringify(preset.policy)
                ? value.policy
                : undefined,
            keep_clients: keepClients,
          },
        });
        // The server may adjust values, such as a minimum above its maximum.
        form.reset(defaultsForMode(saved, null));
        toast.success(`Preset “${value.name}” saved`);
        setConfirmOpen(false);
      } catch (e) {
        toast.error(errorMessage(e, "Could not save"));
      }
    },
  });

  const onResetDefaults = async () => {
    setResetting(true);
    try {
      const defaults = await fetchPresetDefaults(qc);
      form.setFieldValue("policy", defaults);
      toast.message("Defaults loaded. Review and save to apply them.");
    } catch (e) {
      toast.error(errorMessage(e, "Could not load the defaults"));
    } finally {
      setResetting(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        // Enter in a field goes through the same review step as the Save button.
        if (isDraft) form.handleSubmit();
        else if (form.state.isDirty && form.state.isValid) {
          setKeepClients(false);
          setConfirmOpen(true);
        }
      }}
    >
      <div className="mb-4 flex flex-col gap-3 sm:flex-row md:px-1 sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <form.AppField name="color">
            {(field) => <field.ColorPickerField disabled={busy} />}
          </form.AppField>
          <div className="min-w-0 flex-1">
            <form.AppField name="name">
              {(field) => (
                <field.InlineEditField
                  placeholder="Preset name"
                  disabled={busy}
                  startInEditMode={isDraft}
                  ariaLabel="Preset name"
                  className="text-xl font-medium md:text-xl"
                  hint={
                    preset?.is_default
                      ? "Used when a torrent is added without a preset"
                      : "Used by the torrents you add to it"
                  }
                />
              )}
            </form.AppField>
          </div>
        </div>
        {preset && (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClone}
              disabled={busy}
            >
              <Copy /> Duplicate
            </Button>
            {preset.is_default ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-w-36"
                onClick={onResetDefaults}
                disabled={busy}
              >
                {resetting ? <Spinner /> : <RotateCcw />}
                Load defaults
              </Button>
            ) : (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className="min-w-36"
                onClick={onDelete}
                disabled={busy}
              >
                <Trash2 /> Delete
              </Button>
            )}
          </div>
        )}
      </div>

      <UnsavedGuard
        isDirty={() =>
          preset
            ? buildPresetDiff(preset, form.state.values).length > 0
            : form.state.isDirty
        }
      />
      <PresetPolicyFields form={form} fields="policy" />

      <form.Subscribe
        selector={(s) => ({
          isValid: s.isValid,
          isDirty: s.isDirty,
          values: s.values,
        })}
      >
        {({ isValid, isDirty, values }) => {
          const change = clientChange(values.policy);
          const changes = preset
            ? buildPresetDiff(preset, values, profiles)
            : [];
          return (
            <>
              {isDraft ? (
                <SaveBar
                  open
                  message={values.name || "New preset"}
                  discardLabel="Cancel"
                  saveLabel={
                    createMut.isPending ? "Creating…" : "Create preset"
                  }
                  canSave={isValid && !!values.name.trim()}
                  busy={busy}
                  onDiscard={() => onCancel?.()}
                />
              ) : (
                <SaveBar
                  open={isDirty && changes.length > 0}
                  message={
                    isValid ? countChanges(changes.length) : "Check the fields"
                  }
                  saveLabel="Review"
                  canSave={isValid}
                  busy={busy}
                  onDiscard={() => form.reset()}
                />
              )}
              {preset && (
                <SaveConfirmDialog
                  open={confirmOpen}
                  onOpenChange={setConfirmOpen}
                  title={`Save “${preset.name}”?`}
                  description="Applies to every torrent in this preset within seconds."
                  items={changes}
                  pending={updateMut.isPending}
                  confirmLabel="Save preset"
                  onConfirm={() => form.handleSubmit()}
                >
                  {change && (
                    <ExistingTorrentsChoice
                      change={change}
                      keep={keepClients}
                      onChange={setKeepClients}
                    />
                  )}
                </SaveConfirmDialog>
              )}
            </>
          );
        }}
      </form.Subscribe>
    </form>
  );
}

const countChanges = (n: number) =>
  `${n} unsaved ${n === 1 ? "change" : "changes"}`;

function buildPresetDiff(
  preset: Preset,
  value: PresetForm,
  profiles?: ClientProfileSummary[],
): DiffListItem[] {
  const clientName = (id: string | null) =>
    id ? labelOf(id, profiles) : "Default client";
  const items: DiffListItem[] = [];
  if (value.name !== preset.name)
    items.push({ key: "Name", from: preset.name, to: value.name });
  if (value.color.toLowerCase() !== preset.color.toLowerCase())
    items.push({ key: "Colour", from: preset.color, to: value.color });
  const { client_profile_id: client, proxy, ...policy } = value.policy;
  const old = preset.policy;
  if (client !== old.client_profile_id)
    items.push({
      key: "Client",
      from: clientName(old.client_profile_id),
      to: clientName(client),
    });
  if (proxy !== old.proxy) {
    const [from, to] = [describeProxy(old.proxy), describeProxy(proxy)];
    items.push({
      key: "Proxy",
      from,
      to: from === to ? "New password" : to,
    });
  }
  items.push(...diffList(old, policy));
  return items;
}

/* ───────────────────────── ENGINE PANEL ───────────────────────── */

// Split into shell + form so `useAppForm` only mounts with a real
// `defaultValues` — initialising it with an empty object would lock that
// in as the dirty-baseline.
function EnginePanel() {
  const cfg = useConfig();
  if (!cfg.data) {
    return (
      <>
        <p className="py-6 text-muted-foreground">
          {cfg.isLoading ? "Loading settings…" : "Could not load the settings"}
        </p>
        {cfg.isError && <AdvancedSection />}
      </>
    );
  }
  return <EnginePanelForm initial={cfg.data} />;
}

function EnginePanelForm({ initial }: { initial: ConfigBody }) {
  const update = useUpdateConfig();
  const qc = useQueryClient();
  const [resetting, setResetting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [keepClients, setKeepClients] = useState(false);
  const { data: profiles } = useProfiles();
  const { data: presets } = usePresets();
  const clientChange = (id: string) =>
    defaultClientSwitch(
      profiles?.find((p) => p.id === id),
      presets,
      profiles,
    );

  const form = useAppForm({
    defaultValues: initial,
    validators: { onChange: configBodySchema },
    onSubmit: async ({ value }) => {
      const patch = {
        ...diffConfig(initial, value),
        keep_clients: keepClients,
      };
      try {
        const next = await update.mutateAsync(patch);
        form.reset(next);
        toast.success("Settings saved");
        setConfirmOpen(false);
      } catch (e) {
        toast.error(errorMessage(e, "Could not save"));
      }
    },
  });

  const isDirty = () => diffList(initial, form.state.values).length > 0;

  const onReset = async () => {
    setResetting(true);
    try {
      const defaults = await fetchConfigDefaults(qc);
      for (const key of Object.keys(defaults) as (keyof ConfigBody)[]) {
        form.setFieldValue(key, defaults[key]);
      }
      toast.message("Defaults loaded. Review and save to apply them.");
    } catch (e) {
      toast.error(errorMessage(e, "Could not load the defaults"));
    } finally {
      setResetting(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (form.state.isDirty && form.state.isValid) {
          setKeepClients(false);
          setConfirmOpen(true);
        }
      }}
    >
      <UnsavedGuard isDirty={isDirty} />
      <div className="mb-4 flex items-center justify-between gap-3 md:px-1">
        <div>
          <h2 className="text-xl font-medium">Engine</h2>
          <p className="text-xs text-muted-foreground">
            Shared by every preset
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onReset}
          disabled={resetting}
        >
          {resetting ? <Spinner /> : <RotateCcw />}
          Load defaults
        </Button>
      </div>
      <div className="grid items-start gap-4 xl:grid-cols-2 xl:grid-rows-[auto_auto_1fr]">
        <Card className="py-0 xl:col-span-2">
          <CardRows className="mb-0 border-t-0">
            <form.AppField name="default_client">
              {(field) => (
                <field.ClientProfileField
                  label="Default client"
                  hint="Used by presets and torrents that don’t choose their own."
                  required
                />
              )}
            </form.AppField>
          </CardRows>
        </Card>

        <Section
          title="Network"
          description="How this server announces and is reached."
        >
          <form.AppField name="announce_port">
            {(field) => (
              <field.NullableNumberRow
                label="Announce port"
                hint="Empty uses the peer listener port"
                min={1}
                max={65535}
              />
            )}
          </form.AppField>
          <form.Subscribe selector={(s) => s.values.announce_port}>
            {(port) => <ConnectivityRow port={port ?? null} />}
          </form.Subscribe>
          <form.AppField name="max_concurrent_announces">
            {(field) => (
              <field.NumberRow
                label="Announces at once"
                hint="0 means no limit"
                min={0}
              />
            )}
          </form.AppField>
          <form.AppField name="bandwidth_tick_ms">
            {(field) => (
              <field.NumberRow
                label="Bandwidth tick"
                hint="Milliseconds between speed updates"
                min={1}
              />
            )}
          </form.AppField>
        </Section>

        <div className="xl:row-span-2">
          <Section
            title="Tracker connections"
            description="Unless noted, empty fields use the HTTP library’s defaults."
          >
            {(
              [
                [
                  "http_tracker_connect_timeout_secs",
                  "Connect timeout",
                  "Seconds",
                ],
                [
                  "http_tracker_request_timeout_secs",
                  "Request timeout",
                  "Seconds. Empty means 60",
                ],
                [
                  "http_tracker_max_idle_per_host",
                  "Idle connections per host",
                  undefined,
                ],
                [
                  "http_tracker_max_redirects",
                  "Redirects to follow",
                  undefined,
                ],
                ["http_tracker_tcp_keepalive_secs", "TCP keepalive", "Seconds"],
                [
                  "http_tracker_pool_idle_timeout_secs",
                  "Close idle connections after",
                  "Seconds",
                ],
              ] as const
            ).map(([key, label, hint]) => (
              <form.AppField key={key} name={key}>
                {(field) => (
                  <field.NullableNumberRow label={label} hint={hint} min={0} />
                )}
              </form.AppField>
            ))}
          </Section>
        </div>

        <AdvancedSection isDirty={isDirty} />
      </div>

      <form.Subscribe
        selector={(s) => ({ isValid: s.isValid, values: s.values })}
      >
        {({ isValid, values }) => {
          const { default_client, ...rest } = values;
          const changes = diffList(initial, rest);
          if (default_client !== initial.default_client)
            changes.unshift({
              key: "Default client",
              from: labelOf(initial.default_client, profiles),
              to: labelOf(default_client, profiles),
            });
          const change = clientChange(default_client);
          return (
            <>
              <SaveBar
                open={changes.length > 0}
                message={
                  isValid ? countChanges(changes.length) : "Check the fields"
                }
                saveLabel="Review"
                canSave={isValid}
                busy={update.isPending}
                onDiscard={() => form.reset(initial)}
              />
              <SaveConfirmDialog
                open={confirmOpen}
                onOpenChange={setConfirmOpen}
                title="Save engine settings?"
                description="Applies to every preset, from the next announce."
                items={changes}
                pending={update.isPending}
                confirmLabel="Save settings"
                onConfirm={() => form.handleSubmit()}
              >
                {change && (
                  <ExistingTorrentsChoice
                    change={change}
                    keep={keepClients}
                    onChange={setKeepClients}
                  />
                )}
              </SaveConfirmDialog>
            </>
          );
        }}
      </form.Subscribe>
    </form>
  );
}

/** Kept in this browser, so it has its own button. It sits inside the engine form, so it can't be a form. */
function AdvancedSection({ isDirty }: { isDirty?: () => boolean }) {
  const current = getApiUrl();
  const [value, setValue] = useState(current);
  const [error, setError] = useState<string>();
  const [checking, setChecking] = useState(false);

  const unchanged = value.trim() === current;

  const onChange = async () => {
    if (checking || unchanged) return;
    if (isDirty?.()) {
      setError("Save or discard your other changes first");
      return;
    }
    if (!value.trim()) return switchApiUrl("");
    const url = parseApiUrl(value);
    if (!url) {
      setError("Enter a full URL, like http://192.168.1.10:8787");
      return;
    }
    setChecking(true);
    try {
      await checkApiUrl(url);
      switchApiUrl(url);
    } catch (err) {
      setError(errorMessage(err, "Could not change the API URL"));
    } finally {
      setChecking(false);
    }
  };

  return (
    <Card className="py-0">
      <CollapsibleSection
        title="Advanced"
        description="For development. Saved in this browser only."
        badge={current && <Badge variant="success">Custom API URL</Badge>}
      >
        <Field data-invalid={!!error} className="gap-3">
          <FieldContent>
            <FieldLabel htmlFor="api-url">API URL</FieldLabel>
            <FieldDescription id="api-url-hint" className="text-xs">
              The server this page controls. Empty uses the one that serves it.
              Changing it signs you out.
            </FieldDescription>
          </FieldContent>
          <div className="flex gap-2">
            <Input
              id="api-url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder={window.location.origin}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setError(undefined);
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                onChange();
              }}
              aria-invalid={!!error}
              aria-describedby="api-url-hint"
            />
            <Button
              type="button"
              variant="outline"
              onClick={onChange}
              disabled={checking || unchanged}
            >
              {checking && <Spinner />}
              {checking ? "Checking…" : "Change"}
            </Button>
          </div>
          {error && <FieldError>{error}</FieldError>}
        </Field>
      </CollapsibleSection>
    </Card>
  );
}

/* ───────────────────────── HELPERS ───────────────────────── */

function diffConfig(prev: ConfigBody, next: ConfigBody): ConfigUpdate {
  const out: ConfigUpdate = {};
  for (const k of Object.keys(next) as (keyof ConfigBody)[]) {
    if (next[k] !== prev[k]) {
      // @ts-expect-error wide assign across union
      out[k] = next[k];
    }
  }
  return out;
}

function ConnectivityRow({ port }: { port: number | null }) {
  const check = useCheckConnectivity();
  const onClick = async () => {
    try {
      await check.mutateAsync(port ?? undefined);
    } catch (e) {
      toast.error(errorMessage(e, "Port check failed"));
    }
  };
  const r = check.data;
  return (
    <div className="px-4 md:px-5 py-3">
      <Item className="min-h-10 flex-nowrap gap-4 border-0 p-0">
        <ItemContent className="min-w-0 gap-0.5">
          <ItemTitle className="font-medium">Port check</ItemTitle>
          <ItemDescription>
            Tests from outside, over IPv4 and IPv6
          </ItemDescription>
        </ItemContent>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onClick}
          disabled={check.isPending}
        >
          {check.isPending && <Spinner />}
          {check.isPending ? "Checking…" : "Check"}
        </Button>
      </Item>
      {r && (
        <ul className="mt-3 space-y-2" aria-live="polite">
          <FamilyLine label="IPv4" data={r.ipv4} port={r.port} />
          <FamilyLine label="IPv6" data={r.ipv6} port={r.port} />
        </ul>
      )}
    </div>
  );
}

function FamilyLine({
  label,
  data,
  port,
}: {
  label: string;
  data: ConnectivityFamily;
  port: number;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Badge variant={data.reachable ? "success" : "destructive"}>
        {data.reachable ? <Check /> : <X />}
        {label} {data.reachable ? "reachable" : "unreachable"}
      </Badge>
      <span className="text-xs break-all text-muted-foreground tabular-nums">
        {data.public_ip ? `${data.public_ip}:${port}` : data.error}
      </span>
    </li>
  );
}

/* ---- Diff helpers (review-and-save dialogs) ---- */

function fmtVal(v: unknown): string {
  if (v === null || v === undefined) return "Auto";
  if (typeof v === "boolean") return v ? "On" : "Off";
  return String(v);
}

/** `http_tracker_max_redirects` → `HTTP tracker max redirects`. */
function fmtKey(key: string): string {
  const words = key
    .replaceAll("_", " ")
    .replace(/\b(http|tcp)\b/g, (w) => w.toUpperCase());
  return words[0].toUpperCase() + words.slice(1);
}

function diffList<T extends ConfigBody | PresetPolicy>(
  prev: T,
  next: Partial<T>,
): DiffListItem[] {
  return (Object.keys(next) as (keyof T & string)[])
    .filter((k) => next[k] !== prev[k])
    .map((k) => ({
      key: fmtKey(k),
      from: fmtVal(prev[k]),
      to: fmtVal(next[k]),
    }));
}
