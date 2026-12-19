import { createFileRoute } from "@tanstack/react-router";
import { Check, ChevronDown, Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { DiffList, type DiffListItem } from "@/components/diff-list";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardRows,
  CardTitle,
} from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useLast } from "@/hooks/use-last";
import {
  useActivateVariant,
  useClientSource,
  useDeleteClient,
  useProfiles,
  useRegisterClient,
} from "@/lib/queries";
import type { ClientProfileSummary } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authed/clients")({
  component: ClientsPage,
});

type EditorMode = "create" | "clone" | "edit" | "extend";
interface EditorTarget {
  mode: EditorMode;
  initialToml: string;
  /** Client name whose source seeds the editor (clone/edit); null for create/extend. */
  originalClient: string | null;
  /** Bundled client name being extended (extend mode only). */
  extendingClient?: string;
}

/* ──────────────────────────── page ──────────────────────────── */

function ClientsPage() {
  const profiles = useProfiles();
  const list = profiles.data ?? [];
  const active = list.find((p) => p.active) ?? null;

  const [pendingActivate, setPendingActivate] =
    useState<ClientProfileSummary | null>(null);
  const [pendingDeleteClient, setPendingDeleteClient] = useState<Client | null>(
    null,
  );
  const [viewingClient, setViewingClient] = useState<string | null>(null);
  const [editorTarget, setEditorTarget] = useState<EditorTarget | null>(null);

  // Undefined until the user picks: the active client starts open. Null means collapsed.
  const [picked, setPicked] = useState<string | null>();
  const selectedClient = picked === undefined ? active?.client : picked;

  const clients = useMemo(() => groupByClient(list), [list]);

  // Phones expand one client at a time and may collapse it; wide screens always show one.
  const shown = clients.find((c) => c.client === selectedClient) ?? clients[0];

  const onCloneFromSource = (client: string, source: string) =>
    setEditorTarget({
      mode: "clone",
      initialToml: source,
      originalClient: client,
    });
  const onEditFromSource = (client: string, source: string) =>
    setEditorTarget({
      mode: "edit",
      initialToml: source,
      originalClient: client,
    });
  const onExtendBundled = (client: string) =>
    setEditorTarget({
      mode: "extend",
      initialToml: extensionTemplate(client),
      originalClient: null,
      extendingClient: client,
    });

  const variantsProps = {
    onActivate: setPendingActivate,
    onView: setViewingClient,
    onClone: onCloneFromSource,
    onEdit: onEditFromSource,
    onExtend: onExtendBundled,
    onDeleteClient: setPendingDeleteClient,
  };

  return (
    <>
      <PageHeader
        title="Clients"
        description="The torrent client trackers see when you announce."
      >
        <Button
          variant="outline"
          onClick={() =>
            setEditorTarget({
              mode: "create",
              initialToml: TEMPLATE_TOML,
              originalClient: null,
            })
          }
        >
          <Plus /> New client
        </Button>
      </PageHeader>

      <Card className="mb-4">
        <CardHeader>
          <CardTitle className="text-muted-foreground">Announcing as</CardTitle>
          <p className="text-4xl leading-tight break-words md:text-6xl">
            {active ? active.client : "No client"}{" "}
            <span className="text-muted-foreground tabular-nums">
              {active?.version}
            </span>
          </p>
          <CardDescription>
            {active
              ? "Used by every preset that does not choose its own client."
              : "Activate a version below to start announcing."}
          </CardDescription>
        </CardHeader>
      </Card>

      {clients.length === 0 ? (
        <Empty className="py-16">
          <EmptyHeader>
            <EmptyTitle>
              {profiles.isLoading ? "Loading clients…" : "No clients yet"}
            </EmptyTitle>
            {!profiles.isLoading && (
              <EmptyDescription>
                Create one from a TOML file to start announcing.
              </EmptyDescription>
            )}
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="items-start gap-4 lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <ul className="max-md:-mx-4 max-md:divide-y max-md:border-y md:grid md:gap-3">
            {clients.map((c) => {
              const expanded = selectedClient === c.client;
              return (
                <Collapsible
                  key={c.client}
                  asChild
                  open={expanded}
                  onOpenChange={(v) => setPicked(v ? c.client : null)}
                >
                  <li>
                    <Card
                      bleed
                      className={cn(
                        "gap-0 py-0 max-md:mx-0",
                        c === shown && "lg:raised",
                      )}
                    >
                      <ClientButton c={c} />
                      <CollapsibleContent className="pb-5 lg:hidden">
                        <ClientVariants c={c} {...variantsProps} />
                      </CollapsibleContent>
                    </Card>
                  </li>
                </Collapsible>
              );
            })}
          </ul>
          {shown && (
            <Card className="sticky top-24 hidden lg:flex">
              <CardHeader>
                <CardTitle className="text-xl">{shown.client}</CardTitle>
                <CardAction>
                  <Badge>{originLabel(shown)}</Badge>
                </CardAction>
              </CardHeader>
              <ClientVariants
                key={shown.client}
                c={shown}
                className="max-h-[calc(100dvh-19rem)] overflow-y-auto overscroll-contain scroll-fade"
                {...variantsProps}
              />
            </Card>
          )}
        </div>
      )}

      <ActivateDialog
        target={pendingActivate}
        current={active}
        onClose={() => setPendingActivate(null)}
      />
      <DeleteDialog
        target={pendingDeleteClient}
        onClose={() => setPendingDeleteClient(null)}
      />
      <ViewSourceDialog
        client={viewingClient}
        onClose={() => setViewingClient(null)}
        onClone={(source) => {
          if (viewingClient) onCloneFromSource(viewingClient, source);
          setViewingClient(null);
        }}
      />
      <EditorDialog
        target={editorTarget}
        onClose={() => setEditorTarget(null)}
      />
    </>
  );
}

/* ───────────────────────── client list ───────────────────────── */

function originLabel(c: Client): string {
  if (!c.editable) return "Built in";
  return c.hasBundled ? "Built in, extended" : "Yours";
}

function ClientButton({ c }: { c: Client }) {
  const activeVariant = c.variants.find((p) => p.active);
  return (
    <CollapsibleTrigger className="group flex min-h-18 w-full items-center gap-3 px-4 py-3 md:rounded-3xl md:px-5 text-left transition-colors hover:bg-muted/60 -outline-offset-2">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-medium">{c.client}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {c.variants.length} {c.variants.length === 1 ? "version" : "versions"}
          {c.editable && `, ${originLabel(c).toLowerCase()}`}
        </span>
      </span>
      {activeVariant && (
        <Badge variant="success">
          <Check aria-hidden="true" />
          {activeVariant.version}
        </Badge>
      )}
      <ChevronDown
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180 lg:-rotate-90!"
      />
    </CollapsibleTrigger>
  );
}

function ClientVariants({
  c,
  className,
  onActivate,
  onView,
  onClone,
  onEdit,
  onExtend,
  onDeleteClient,
}: {
  c: Client;
  /** Applied to the version list. */
  className?: string;
  onActivate: (p: ClientProfileSummary) => void;
  onView: (client: string) => void;
  onClone: (client: string, source: string) => void;
  onEdit: (client: string, source: string) => void;
  onExtend: (client: string) => void;
  onDeleteClient: (c: Client) => void;
}) {
  const [pendingAction, setPendingAction] = useState<null | "clone" | "edit">(
    null,
  );
  const lazy = useClientSource(pendingAction ? c.client : null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: callbacks are stable; rerunning when pending+data resolve is the whole point
  useEffect(() => {
    if (!pendingAction || !lazy.data) return;
    if (pendingAction === "clone") onClone(c.client, lazy.data.toml);
    if (pendingAction === "edit") onEdit(c.client, lazy.data.toml);
    setPendingAction(null);
  }, [pendingAction, lazy.data]);

  return (
    <>
      <CardContent className="flex flex-wrap gap-2 pb-4 lg:pb-0">
        {c.hasBundled && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => onExtend(c.client)}
          >
            <Plus /> Add version
          </Button>
        )}
        <Button size="sm" variant="secondary" onClick={() => onView(c.client)}>
          View source
        </Button>
        {c.editable ? (
          <>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setPendingAction("edit")}
              disabled={pendingAction === "edit"}
            >
              <Pencil /> Edit
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => onDeleteClient(c)}
            >
              <Trash2 /> Delete
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setPendingAction("clone")}
            disabled={pendingAction === "clone"}
          >
            <Copy /> Duplicate
          </Button>
        )}
      </CardContent>
      <CardRows className={className}>
        {c.variants.map((p) => (
          <div
            key={p.id}
            className="flex min-h-15 items-center gap-3 px-4 py-2 md:pl-5"
          >
            <span className="min-w-0 flex-1 truncate text-base font-medium tabular-nums">
              {p.version}
              {p.editable && c.hasBundled && (
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  Yours
                </span>
              )}
            </span>
            {p.active ? (
              <Badge variant="success">
                <Check aria-hidden="true" /> Active
              </Badge>
            ) : (
              <Button size="sm" variant="outline" onClick={() => onActivate(p)}>
                Activate
              </Button>
            )}
          </div>
        ))}
      </CardRows>
    </>
  );
}

/* ───────────────────────── grouping ───────────────────────── */

interface Client {
  client: string;
  /** True if any user-owned (editable) variants are registered for this client. */
  editable: boolean;
  /** True if any bundled (read-only) variants are registered for this client. */
  hasBundled: boolean;
  variants: ClientProfileSummary[];
}

function groupByClient(list: ClientProfileSummary[]): Client[] {
  const map = new Map<string, ClientProfileSummary[]>();
  for (const p of list) {
    const arr = map.get(p.client) ?? [];
    arr.push(p);
    map.set(p.client, arr);
  }
  return [...map.entries()]
    .map(([client, variants]) => ({
      client,
      editable: variants.some((v) => v.editable),
      hasBundled: variants.some((v) => !v.editable),
      variants: [...variants].sort((a, b) =>
        compareVersionsDesc(a.version, b.version),
      ),
    }))
    .sort((a, b) => a.client.localeCompare(b.client));
}

function compareVersionsDesc(a: string, b: string): number {
  const pa = a.split(/[._-]/).map((p) => Number.parseInt(p, 10));
  const pb = b.split(/[._-]/).map((p) => Number.parseInt(p, 10));
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const av = Number.isFinite(pa[i]) ? pa[i] : 0;
    const bv = Number.isFinite(pb[i]) ? pb[i] : 0;
    if (av !== bv) return bv - av;
  }
  return b.localeCompare(a);
}

/* ───────────────────────── dialogs ───────────────────────── */

function ActivateDialog({
  target,
  current,
  onClose,
}: {
  target: ClientProfileSummary | null;
  current: ClientProfileSummary | null;
  onClose: () => void;
}) {
  const activate = useActivateVariant();
  const onConfirm = async () => {
    if (!target) return;
    try {
      await activate.mutateAsync(target.id);
      toast.success(`${target.client} ${target.version} activated`);
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Could not activate this version",
      );
    } finally {
      onClose();
    }
  };
  const fmt = (p: ClientProfileSummary | null | undefined) =>
    p ? `${p.client} ${p.version}` : "—";
  const shown = useLast(target);
  const rows: DiffListItem[] = shown
    ? [{ key: "Client", from: fmt(current), to: fmt(shown) }]
    : [];
  return (
    <Dialog open={!!target} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Activate this version?</DialogTitle>
          <DialogDescription>
            Trackers see it from the next announce. The choice lasts until the
            server restarts.
          </DialogDescription>
        </DialogHeader>

        <DiffList items={rows} />

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={activate.isPending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={onConfirm}
            disabled={activate.isPending}
          >
            {activate.isPending ? "Activating…" : "Activate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({
  target,
  onClose,
}: {
  target: Client | null;
  onClose: () => void;
}) {
  const del = useDeleteClient();
  const shown = useLast(target);
  const onConfirm = async () => {
    if (!target) return;
    try {
      await del.mutateAsync(target.client);
      toast.success(`Deleted ${target.client}`);
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Could not delete the client",
      );
    } finally {
      onClose();
    }
  };
  return (
    <Dialog open={!!target} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Delete {shown?.client}?</DialogTitle>
          <DialogDescription>
            {shown?.hasBundled
              ? "Removes the versions you added. Built-in versions stay. This cannot be undone."
              : `Removes ${shown?.variants.length === 1 ? "its version" : `all ${shown?.variants.length ?? 0} versions`}. This cannot be undone.`}
          </DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={del.isPending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={onConfirm}
            disabled={del.isPending}
          >
            {del.isPending ? "Deleting…" : "Delete client"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ViewSourceDialog({
  client,
  onClose,
  onClone,
}: {
  client: string | null;
  onClose: () => void;
  onClone: (source: string) => void;
}) {
  const shown = useLast(client);
  const q = useClientSource(shown);
  return (
    <Dialog open={!!client} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{shown}</DialogTitle>
          <DialogDescription>
            {q.data?.editable
              ? "Your client definition."
              : "Built in and read-only. Duplicate it to make your own."}
          </DialogDescription>
        </DialogHeader>
        <div className="rounded-2xl bg-muted">
          <pre className="max-h-[60svh] overflow-y-auto overscroll-contain scroll-fade p-4 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap">
            {q.isLoading ? "Loading…" : (q.data?.toml ?? "")}
          </pre>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button
            type="button"
            onClick={() => q.data && onClone(q.data.toml)}
            disabled={!q.data}
          >
            <Copy /> Duplicate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditorDialog({
  target,
  onClose,
}: {
  target: EditorTarget | null;
  onClose: () => void;
}) {
  const register = useRegisterClient();
  const shown = useLast(target);
  const [toml, setToml] = useState("");

  const needSource =
    !!shown && shown.originalClient !== null && !shown.initialToml;
  const sourceQ = useClientSource(
    needSource ? (shown?.originalClient ?? null) : null,
  );
  useEffect(() => {
    if (!target) return;
    if (target.initialToml) setToml(target.initialToml);
    else if (sourceQ.data) setToml(sourceQ.data.toml);
    else setToml("");
  }, [target, sourceQ.data]);

  if (!shown) return null;
  const copy = editorCopy(shown);
  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const out = await register.mutateAsync(toml);
      toast.success(`${out.client} saved`);
      onClose();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not save the client",
      );
    }
  };

  return (
    <Dialog open={!!target} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="grid gap-4">
          <Label htmlFor="toml">Definition (TOML)</Label>
          <Textarea
            id="toml"
            value={toml}
            onChange={(e) => setToml(e.target.value)}
            spellCheck={false}
            className="-mt-2 h-[50dvh] field-sizing-fixed resize-none rounded-2xl p-4 font-mono leading-relaxed md:text-xs"
          />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={register.isPending || !toml}>
              {register.isPending ? "Saving…" : copy.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function editorCopy(target: EditorTarget): {
  title: string;
  description: string;
  submit: string;
} {
  switch (target.mode) {
    case "create":
      return {
        title: "New client",
        description:
          "Set a client name and at least one [[variant]] block, one per version.",
        submit: "Create client",
      };
    case "clone":
      return {
        title: `Duplicate ${target.originalClient}`,
        description: "Change the client name before saving.",
        submit: "Create client",
      };
    case "edit":
      return {
        title: `Edit ${target.originalClient}`,
        description: "Keep the client name to overwrite this definition.",
        submit: "Save changes",
      };
    case "extend":
      return {
        title: `Add a version to ${target.extendingClient}`,
        description:
          "Write only [[variant]] blocks. Everything else comes from the built-in client.",
        submit: "Add version",
      };
  }
}

function extensionTemplate(client: string): string {
  return `# Extension overlay on bundled ${client}.
# Only [[variant]] blocks; base config is inherited from the bundled doc.
client = "${client}"

[[variant]]
version = "x.y.z"
headers_patch = [
    { name = "User-Agent", value = "${client}/x.y.z" },
]

[variant.peer_id_generator.algorithm]
# Override only what changed in this version (e.g. version-encoded prefix).
# pattern = "-..-[A-Za-z0-9]{12}"
`;
}

const TEMPLATE_TOML = `client = "my-client"
display_name = "My client"
query = "info_hash={infohash}&peer_id={peerid}&port={port}&uploaded={uploaded}&downloaded={downloaded}&left={left}&event={event}&numwant={numwant}&compact=1"
numwant = 200
numwant_on_stop = 0

[[request_headers]]
name = "User-Agent"
value = "my-client/1.0.0"

[peer_id_generator]
refresh_on = "torrent_volatile"

[peer_id_generator.algorithm]
type = "regex"
pattern = "-MC1000-[A-Za-z0-9]{12}"

[url_encoder]
encoding_exclusion_pattern = "[A-Za-z0-9_~\\\\(\\\\)\\\\!\\\\.\\\\*-]"
encoded_hex_case = "lower"

[[variant]]
version = "1.0.0"

[[variant]]
version = "1.1.0"
headers_patch = [
    { name = "User-Agent", value = "my-client/1.1.0" },
]

[variant.peer_id_generator.algorithm]
pattern = "-MC1100-[A-Za-z0-9]{12}"
`;
