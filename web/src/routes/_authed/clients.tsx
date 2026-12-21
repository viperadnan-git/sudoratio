import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Check, ChevronDown, Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { DiscardDialog } from "@/components/discard-dialog";
import { PageHeader } from "@/components/page-header";
import { SaveConfirmDialog } from "@/components/save-confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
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
import { errorMessage } from "@/lib/api";
import {
  type Client,
  clientLabel,
  clientName,
  groupByClient,
} from "@/lib/clients";
import {
  clientSourceQuery,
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
  /** The client being cloned, edited or extended. */
  client?: string;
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

  // Phones expand one client at a time and may collapse it; wide screens keep the last one.
  const lastSelected = useLast(selectedClient ?? null);
  const shown = clients.find((c) => c.client === lastSelected) ?? clients[0];

  const onCloneFromSource = (client: string, source: string) =>
    setEditorTarget({
      mode: "clone",
      initialToml: source,
      client,
    });
  const onEditFromSource = (client: string, source: string) =>
    setEditorTarget({
      mode: "edit",
      initialToml: source,
      client,
    });
  const onExtendBundled = (client: string) =>
    setEditorTarget({
      mode: "extend",
      initialToml: extensionTemplate(client),
      client,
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
        description={
          active ? (
            <>
              Trackers see{" "}
              <span className="text-foreground tabular-nums">
                {clientLabel(active)}
              </span>
              , unless a preset has its own client.
            </>
          ) : (
            "The torrent client trackers see when you announce."
          )
        }
      >
        <Button
          variant="outline"
          onClick={() =>
            setEditorTarget({
              mode: "create",
              initialToml: TEMPLATE_TOML,
            })
          }
        >
          <Plus /> New client
        </Button>
      </PageHeader>

      {clients.length === 0 ? (
        <Empty className="py-16">
          <EmptyHeader>
            <EmptyTitle>
              {profiles.isError
                ? "Could not load clients"
                : profiles.data
                  ? "No clients yet"
                  : "Loading clients…"}
            </EmptyTitle>
            {profiles.data && (
              <EmptyDescription>
                Create one from a TOML file to start announcing.
              </EmptyDescription>
            )}
          </EmptyHeader>
          {profiles.isError && (
            <Button variant="secondary" onClick={() => profiles.refetch()}>
              Try again
            </Button>
          )}
        </Empty>
      ) : (
        <div className="items-start gap-4 md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Card bleed className="py-0">
            <ul className="divide-y max-md:border-y">
              {clients.map((c) => (
                <Collapsible
                  key={c.client}
                  asChild
                  open={selectedClient === c.client}
                  onOpenChange={(v) => setPicked(v ? c.client : null)}
                >
                  <li>
                    <ClientButton c={c} shown={c === shown} />
                    <CollapsibleContent className="pb-5 md:hidden">
                      <ClientVariants c={c} {...variantsProps} />
                    </CollapsibleContent>
                  </li>
                </Collapsible>
              ))}
            </ul>
          </Card>
          {shown && (
            <Card className="sticky top-24 hidden md:flex">
              <CardHeader>
                <CardTitle>{clientName(shown.client)}</CardTitle>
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

/** `shown` marks the client in the panel beside the list, which phones don't have. */
function ClientButton({ c, shown }: { c: Client; shown: boolean }) {
  const activeVariant = c.variants.find((p) => p.active);
  return (
    <CollapsibleTrigger
      className={cn(
        "group flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/60 -outline-offset-2 md:px-5",
        shown && "md:bg-accent md:hover:bg-accent",
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">
          {clientName(c.client)}
        </span>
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
        className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180 md:-rotate-90!"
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
  const qc = useQueryClient();
  const [loading, setLoading] = useState(false);
  const withSource = async (use: (client: string, source: string) => void) => {
    setLoading(true);
    try {
      const { toml } = await qc.fetchQuery(clientSourceQuery(c.client));
      use(c.client, toml);
    } catch (e) {
      toast.error(errorMessage(e, "Could not load the client"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <CardContent className="flex flex-wrap gap-2 pb-4 md:pb-0">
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
              onClick={() => withSource(onEdit)}
              disabled={loading}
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
            onClick={() => withSource(onClone)}
            disabled={loading}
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
            <span className="min-w-0 flex-1 truncate font-medium tabular-nums">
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
      toast.success(`${clientLabel(target)} activated`);
    } catch (e) {
      toast.error(errorMessage(e, "Could not activate this version"));
    } finally {
      onClose();
    }
  };
  const fmt = (p: ClientProfileSummary | null | undefined) =>
    p ? clientLabel(p) : "—";
  const shown = useLast(target);
  return (
    <SaveConfirmDialog
      open={!!target}
      onOpenChange={(v) => !v && onClose()}
      title="Activate this version?"
      description="Trackers see it from the next announce. The choice lasts until the server restarts."
      items={[{ key: "Client", from: fmt(current), to: fmt(shown) }]}
      pending={activate.isPending}
      confirmLabel="Activate"
      pendingLabel="Activating…"
      onConfirm={onConfirm}
    />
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
      toast.success(`Deleted ${clientName(target.client)}`);
    } catch (e) {
      toast.error(errorMessage(e, "Could not delete the client"));
    } finally {
      onClose();
    }
  };
  return (
    <Dialog open={!!target} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Delete {shown && clientName(shown.client)}?</DialogTitle>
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
          <DialogTitle>{shown && clientName(shown)}</DialogTitle>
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
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (target) setToml(target.initialToml);
  }, [target]);

  if (!shown) return null;
  const dirty = toml !== shown.initialToml;
  const askFirst = () => !register.isPending && setConfirming(true);
  const copy = editorCopy(shown);
  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const out = await register.mutateAsync(toml);
      toast.success(`${clientName(out.client)} saved`);
      onClose();
    } catch (err) {
      toast.error(errorMessage(err, "Could not save the client"));
    }
  };

  return (
    <Dialog
      open={!!target}
      onOpenChange={(v) => !v && onClose()}
      dismissible={!dirty && !register.isPending}
      onBlockedClose={askFirst}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="grid gap-4">
          <Label htmlFor="toml">Definition (TOML)</Label>
          <Textarea
            id="toml"
            data-vaul-no-drag
            value={toml}
            onChange={(e) => setToml(e.target.value)}
            spellCheck={false}
            className="-mt-2 h-[50dvh] field-sizing-fixed resize-none rounded-2xl p-4 font-mono leading-relaxed md:text-xs"
          />
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={register.isPending}
              onClick={dirty ? askFirst : onClose}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={register.isPending || !toml}>
              {register.isPending ? "Saving…" : copy.submit}
            </Button>
          </DialogFooter>
        </form>
        <DiscardDialog
          open={confirming}
          description="This definition has edits that are not saved."
          onKeep={() => setConfirming(false)}
          onDiscard={() => {
            setConfirming(false);
            onClose();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function editorCopy(target: EditorTarget): {
  title: string;
  description: string;
  submit: string;
} {
  const name = clientName(target.client ?? "");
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
        title: `Duplicate ${name}`,
        description: "Change the client name before saving.",
        submit: "Create client",
      };
    case "edit":
      return {
        title: `Edit ${name}`,
        description: "Keep the client name to overwrite this definition.",
        submit: "Save changes",
      };
    case "extend":
      return {
        title: `Add a version to ${name}`,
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
