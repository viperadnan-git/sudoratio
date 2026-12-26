import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, FileUp, TriangleAlert, X } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { ClientSelect } from "@/components/client-select";
import { PresetIcon } from "@/components/preset-chip";
import { PresetPickerDialog } from "@/components/preset-picker-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from "@/components/ui/field";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSeparator,
  ItemTitle,
} from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { useActivePreset } from "@/hooks/use-active-preset";
import { ApiError, errorMessage } from "@/lib/api";
import { effectiveClient, pinnedClient } from "@/lib/clients";
import { fmtBytes } from "@/lib/format";
import { PRESET_SWATCHES } from "@/lib/preset-colors";
import {
  invalidateTorrents,
  useAddTorrent,
  usePresets,
  useProfiles,
} from "@/lib/queries";
import { cn } from "@/lib/utils";

type ItemStatus = "pending" | "uploading" | "ok" | "duplicate" | "error";

type TorrentFile = {
  id: string;
  file: File;
  status: ItemStatus;
  message?: string;
};

let nextItemId = 0;
const newItem = (file: File): TorrentFile => ({
  id: `${Date.now()}-${nextItemId++}`,
  file,
  status: "pending",
});

const onlyTorrents = (files: FileList | File[]) =>
  Array.from(files).filter(
    (f) =>
      f.name.toLowerCase().endsWith(".torrent") ||
      f.type === "application/x-bittorrent",
  );

/** `children` is the trigger button. */
export function AddTorrentDialog({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<TorrentFile[]>([]);
  const [hover, setHover] = useState(false);
  const [downloadBeforeSeed, setDownloadBeforeSeed] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const qc = useQueryClient();
  const add = useAddTorrent();
  const activeId = useActivePreset();
  const { data: presets } = usePresets();
  const { data: profiles } = useProfiles();
  const initialPresetId = activeId !== "all" ? activeId : "default";
  const [presetId, setPresetId] = useState<string>(initialPresetId);
  /** Null follows the preset. */
  const [client, setClient] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickedPreset =
    (presets ?? []).find((p) => p.id === presetId) ??
    (presets ?? []).find((p) => p.is_default);
  const presetClient = effectiveClient(pickedPreset, profiles);
  const fromPreset = !!pinnedClient(pickedPreset, profiles);

  const reset = () => {
    setItems([]);
    setDownloadBeforeSeed(false);
    setBusy(false);
    setClient(null);
    setPresetId(activeId !== "all" ? activeId : "default");
  };

  const appendFiles = (incoming: FileList | File[]) => {
    const torrents = onlyTorrents(incoming);
    const skipped = (incoming.length ?? 0) - torrents.length;
    if (skipped > 0) {
      toast.error(
        `Skipped ${skipped} non-torrent file${skipped === 1 ? "" : "s"}`,
      );
    }
    if (torrents.length === 0) return;
    setItems((prev) => {
      const seen = new Set(prev.map((i) => `${i.file.name}|${i.file.size}`));
      const fresh = torrents
        .filter((f) => !seen.has(`${f.name}|${f.size}`))
        .map(newItem);
      return [...prev, ...fresh];
    });
  };

  const removeItem = (id: string) =>
    setItems((prev) => prev.filter((i) => i.id !== id));

  const setItemStatus = (id: string, status: ItemStatus, message?: string) =>
    setItems((prev) =>
      prev.map((i) => (i.id === id ? { ...i, status, message } : i)),
    );

  const onSubmit = async () => {
    const queued = items.filter((i) => i.status !== "ok");
    if (queued.length === 0) return;
    setBusy(true);
    let added = 0;
    let duplicate = 0;
    let failed = 0;
    for (const item of queued) {
      setItemStatus(item.id, "uploading");
      try {
        await add.mutateAsync({
          file: item.file,
          downloadBeforeSeed,
          presetId,
          client,
        });
        setItemStatus(item.id, "ok");
        added += 1;
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          setItemStatus(item.id, "duplicate", "Already added");
          duplicate += 1;
        } else {
          setItemStatus(
            item.id,
            "error",
            errorMessage(e, "Could not add this file"),
          );
          failed += 1;
        }
      }
    }
    await invalidateTorrents(qc);
    setBusy(false);

    const parts: string[] = [];
    if (added) parts.push(`${added} added`);
    if (duplicate) parts.push(`${duplicate} already present`);
    if (failed) parts.push(`${failed} failed`);
    const summary = parts.join(", ");

    if (failed === 0) {
      toast.success(summary || "Done");
      setOpen(false);
      reset();
    } else {
      toast.error(summary);
    }
  };

  const totalBytes = items.reduce((acc, i) => acc + i.file.size, 0);
  const remainingCount = items.filter((i) => i.status !== "ok").length;
  const submitLabel = busy
    ? "Adding…"
    : remainingCount <= 1
      ? "Add torrent"
      : `Add ${remainingCount} torrents`;

  return (
    <Dialog
      open={open}
      dismissible={!busy}
      onOpenChange={(v) => {
        setOpen(v);
        // On open, not on close: the preset in view may have changed since.
        if (v) reset();
      }}
    >
      <DialogTrigger asChild>{children}</DialogTrigger>

      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add torrents</DialogTitle>
          <DialogDescription>
            {items.length === 0
              ? "Announcing starts as soon as a slot is free."
              : `${items.length} ${items.length === 1 ? "file" : "files"}, ${fmtBytes(totalBytes)}`}
          </DialogDescription>
        </DialogHeader>

        <input
          ref={inputRef}
          type="file"
          accept=".torrent,application/x-bittorrent"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) appendFiles(e.target.files);
            e.target.value = "";
          }}
        />

        <Button
          type="button"
          variant="outline"
          onClick={() => inputRef.current?.click()}
          onDragEnter={(e) => {
            e.preventDefault();
            setHover(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setHover(true);
          }}
          onDragLeave={() => setHover(false)}
          onDrop={(e) => {
            e.preventDefault();
            setHover(false);
            if (e.dataTransfer.files) appendFiles(e.dataTransfer.files);
          }}
          disabled={busy}
          className={cn(
            "h-auto w-full gap-3 rounded-2xl border-dashed px-4 active:scale-100",
            items.length === 0 ? "flex-col py-10" : "py-4",
            hover && "border-foreground bg-accent",
          )}
        >
          <FileUp aria-hidden="true" className="size-6" strokeWidth={1.75} />
          {items.length === 0 ? "Choose or drop .torrent files" : "Add more"}
        </Button>

        {items.length > 0 && (
          <div className="rounded-2xl bg-muted">
            <ol className="max-h-60 divide-y overflow-y-auto overscroll-contain scroll-fade">
              {items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  onRemove={busy ? undefined : () => removeItem(item.id)}
                />
              ))}
            </ol>
          </div>
        )}

        <ItemGroup role="group" className="gap-0 rounded-2xl bg-muted">
          <Item
            asChild
            className="min-h-14 flex-nowrap gap-3 rounded-b-none border-0 px-4 py-0 text-left hover:bg-accent"
          >
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              disabled={busy}
            >
              <ItemContent>
                <ItemTitle className="font-medium">Preset</ItemTitle>
              </ItemContent>
              <PresetIcon
                color={pickedPreset?.color ?? PRESET_SWATCHES[0].hex}
              />
              <span className="truncate">
                {pickedPreset?.name ?? "Default"}
              </span>
              <ChevronDown
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
            </button>
          </Item>
          <ItemSeparator className="my-0" />
          <Item className="min-h-14 flex-col items-stretch gap-3 border-0 px-4 py-3 sm:flex-row sm:flex-nowrap sm:items-center">
            <ItemContent className="min-w-0">
              <ItemTitle className="font-medium">Client</ItemTitle>
              <ItemDescription
                className="line-clamp-none break-words"
                aria-live="polite"
              >
                {client
                  ? "Custom. "
                  : fromPreset
                    ? `From the preset ${pickedPreset?.name}`
                    : "The default client"}
                {client && (
                  <Button
                    type="button"
                    variant="link"
                    onClick={() => setClient(null)}
                    disabled={busy}
                    className="h-auto rounded-sm p-0 text-xs underline"
                  >
                    {fromPreset ? "Use the preset’s" : "Use the default"}
                  </Button>
                )}
              </ItemDescription>
            </ItemContent>
            <ClientSelect
              value={client ?? presetClient?.id}
              onChange={(id) => setClient(id === presetClient?.id ? null : id)}
              disabled={busy}
              className="sm:w-68"
            />
          </Item>
          <ItemSeparator className="my-0" />
          <Field
            orientation="horizontal"
            className="min-h-14 gap-3 px-4 py-2 has-[>[data-slot=field-content]]:items-center"
          >
            <FieldContent>
              <FieldLabel htmlFor="download-before-seed">
                Download first
              </FieldLabel>
              <FieldDescription className="text-xs">
                Simulate the download before seeding
              </FieldDescription>
            </FieldContent>
            <Switch
              id="download-before-seed"
              checked={downloadBeforeSeed}
              onCheckedChange={setDownloadBeforeSeed}
              disabled={busy}
            />
          </Field>
        </ItemGroup>

        <PresetPickerDialog
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          selectedId={presetId}
          onSelect={(id) => {
            setPresetId(id);
            setPickerOpen(false);
          }}
          title="Choose a preset"
          description="Applies to every file you are adding."
        />

        <DialogFooter>
          <DialogCancel onClick={() => setOpen(false)} disabled={busy} />
          <Button disabled={items.length === 0 || busy} onClick={onSubmit}>
            {submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ItemRow({
  item,
  onRemove,
}: {
  item: TorrentFile;
  onRemove?: () => void;
}) {
  return (
    <Item asChild className="flex-nowrap rounded-none py-2 pr-2 pl-4">
      <li>
        <ItemContent className="min-w-0 gap-0">
          <ItemTitle
            className="block max-w-full truncate"
            title={item.file.name}
          >
            {item.file.name}
          </ItemTitle>
          <ItemDescription
            className={cn(
              item.status === "error"
                ? "line-clamp-none text-destructive"
                : "line-clamp-1",
            )}
            title={item.message}
          >
            {item.message ?? fmtBytes(item.file.size)}
          </ItemDescription>
        </ItemContent>
        <ItemActions>
          <ItemStatusIcon status={item.status} />
          {onRemove && item.status !== "ok" && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onRemove}
              aria-label={`Remove ${item.file.name}`}
            >
              <X />
            </Button>
          )}
        </ItemActions>
      </li>
    </Item>
  );
}

function ItemStatusIcon({ status }: { status: ItemStatus }) {
  if (status === "uploading") return <Spinner aria-label="Adding" />;
  if (status === "ok")
    return <Check className="size-4 text-success" aria-label="Added" />;
  if (status === "error")
    return (
      <TriangleAlert className="size-4 text-destructive" aria-label="Failed" />
    );
  return null;
}
