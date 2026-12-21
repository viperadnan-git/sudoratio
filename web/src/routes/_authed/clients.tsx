import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Check, ChevronDown, Copy, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CodeEditor } from "@/components/code-editor";
import { DiscardDialog } from "@/components/discard-dialog";
import { ExistingTorrentsChoice } from "@/components/existing-torrents-choice";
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
import { FieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { useLast } from "@/hooks/use-last";
import { errorMessage } from "@/lib/api";
import {
  type Client,
  clientLabel,
  copyOfClient,
  defaultClientSwitch,
  groupByClient,
  renumber,
} from "@/lib/clients";
import {
  type ClientChange,
  clientSourceQuery,
  fetchClientVersion,
  useChangeClient,
  useClientSource,
  usePresets,
  useProfiles,
  useUpdateConfig,
} from "@/lib/queries";
import type { ClientProfileSummary } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authed/clients")({
  component: ClientsPage,
});

interface EditorTarget {
  title: string;
  description: string;
  submit: string;
  toml: string;
  /** Set when editing one version instead of a whole client file. */
  version?: {
    initial: string;
    /** For a new version: what it can start from. `toml` inherits from `current`. */
    base?: {
      current: string;
      options: string[];
      load: (version: string) => Promise<string>;
    };
  };
  change: (toml: string, version: string) => ClientChange;
}

interface DeleteTarget {
  client: Client;
  /** Without it, the whole client goes. */
  version?: ClientProfileSummary;
}

const FILE_HINT =
  "Each [version] block is one version. It can inherit from another and set only what differs.";

/* ──────────────────────────── page ──────────────────────────── */

function ClientsPage() {
  const profiles = useProfiles();
  const list = profiles.data ?? [];
  const current = list.find((p) => p.default) ?? null;

  const [newDefault, setNewDefault] = useState<ClientProfileSummary | null>(
    null,
  );
  const [deleting, setDeleting] = useState<DeleteTarget | null>(null);
  const [viewingClient, setViewingClient] = useState<Client | null>(null);
  const [editorTarget, setEditorTarget] = useState<EditorTarget | null>(null);

  // Undefined until the user picks: the default client starts open. Null means collapsed.
  const [picked, setPicked] = useState<string | null>();
  const selectedClient = picked === undefined ? current?.client : picked;

  const clients = useMemo(() => groupByClient(list), [list]);

  // Phones expand one client at a time and may collapse it; wide screens keep the last one.
  const lastSelected = useLast(selectedClient ?? null);
  const shown = clients.find((c) => c.client === lastSelected) ?? clients[0];

  const variantsProps = {
    onMakeDefault: setNewDefault,
    onView: setViewingClient,
    onOpenEditor: setEditorTarget,
    onDelete: setDeleting,
  };

  return (
    <>
      <PageHeader
        title="Clients"
        description={
          current ? (
            <>
              Trackers see{" "}
              <span className="text-foreground tabular-nums">
                {clientLabel(current)}
              </span>
              , unless a preset or torrent has its own client.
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
              title: "New client",
              description: FILE_HINT,
              submit: "Create client",
              toml: TEMPLATE_TOML,
              change: (toml) => ({ type: "create", toml }),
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
                <CardTitle>{shown.name}</CardTitle>
                <CardAction>
                  <Badge>{shown.hasBundled ? "Built in" : "Yours"}</Badge>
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

      <DefaultDialog
        target={newDefault}
        current={current}
        onClose={() => setNewDefault(null)}
      />
      <DeleteDialog target={deleting} onClose={() => setDeleting(null)} />
      <ViewSourceDialog
        client={viewingClient}
        onClose={() => setViewingClient(null)}
      />
      <EditorDialog
        target={editorTarget}
        onClose={() => setEditorTarget(null)}
      />
    </>
  );
}

/* ───────────────────────── client list ───────────────────────── */

function versionCount(c: Client): string {
  const total = c.variants.length;
  const count = `${total} ${total === 1 ? "version" : "versions"}`;
  const yours = c.variants.filter((v) => v.editable).length;
  if (!yours) return count;
  return c.hasBundled ? `${count}, ${yours} yours` : `${count}, yours`;
}

/** `shown` marks the client in the panel beside the list, which phones don't have. */
function ClientButton({ c, shown }: { c: Client; shown: boolean }) {
  const defaultVariant = c.variants.find((p) => p.default);
  return (
    <CollapsibleTrigger
      className={cn(
        "group flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/60 -outline-offset-2 md:px-5",
        shown && "md:bg-accent md:hover:bg-accent",
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{c.name}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {versionCount(c)}
        </span>
      </span>
      {defaultVariant && (
        <Badge variant="success" title="Default client">
          <Check aria-hidden="true" />
          {defaultVariant.version}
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
  onMakeDefault,
  onView,
  onOpenEditor,
  onDelete,
}: {
  c: Client;
  /** Applied to the version list. */
  className?: string;
  onMakeDefault: (p: ClientProfileSummary) => void;
  onView: (c: Client) => void;
  onOpenEditor: (target: EditorTarget) => void;
  onDelete: (target: DeleteTarget) => void;
}) {
  const qc = useQueryClient();
  const [loading, setLoading] = useState(false);
  const { name } = c;
  const latest = c.variants[0];

  const openWith = async (load: () => Promise<EditorTarget>) => {
    setLoading(true);
    try {
      onOpenEditor(await load());
    } catch (e) {
      toast.error(errorMessage(e, "Could not load the client"));
    } finally {
      setLoading(false);
    }
  };
  const source = async () =>
    (await qc.fetchQuery(clientSourceQuery(c.client))).toml;

  const starterFor = async (version: string) =>
    (await fetchClientVersion(c.client, version)).starter;

  const addVersion = () =>
    openWith(async () => ({
      title: `Add a version to ${name}`,
      description:
        "Set what differs from the version it starts from. Check the User-Agent and peer ID.",
      submit: "Add version",
      toml: await starterFor(latest.version),
      version: {
        initial: "",
        base: {
          current: latest.version,
          options: c.variants.map((v) => v.version),
          load: starterFor,
        },
      },
      change: (toml, version) => ({
        type: "addVersion",
        client: c.client,
        body: { version, settings: toml },
      }),
    }));
  const editVersion = (p: ClientProfileSummary) =>
    openWith(async () => ({
      title: `Edit ${clientLabel(p)}`,
      description: "Anything you leave out comes from the version it inherits.",
      submit: "Save version",
      toml: (await fetchClientVersion(c.client, p.version)).settings,
      version: { initial: p.version },
      change: (toml, version) => ({
        type: "updateVersion",
        client: c.client,
        version: p.version,
        body: { version, settings: toml },
      }),
    }));
  const editFile = () =>
    openWith(async () => ({
      title: `Edit ${name}`,
      description: FILE_HINT,
      submit: "Save client",
      toml: await source(),
      change: (toml) => ({ type: "replace", client: c.client, toml }),
    }));
  const duplicate = () =>
    openWith(async () => ({
      title: `Duplicate ${name}`,
      description: "Makes a separate client of your own. Give it a name.",
      submit: "Create client",
      toml: copyOfClient(c.client, await source()),
      change: (toml) => ({ type: "create", toml }),
    }));

  return (
    <>
      <CardContent className="flex flex-wrap gap-2 pb-4 md:pb-0">
        <Button
          size="sm"
          variant="secondary"
          onClick={addVersion}
          disabled={loading}
        >
          <Plus /> Add version
        </Button>
        {c.hasBundled ? (
          <Button size="sm" variant="secondary" onClick={() => onView(c)}>
            View source
          </Button>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            onClick={editFile}
            disabled={loading}
          >
            Edit source
          </Button>
        )}
        <Button
          size="sm"
          variant="secondary"
          onClick={duplicate}
          disabled={loading}
        >
          <Copy /> Duplicate
        </Button>
        {!c.hasBundled && (
          <Button
            size="sm"
            variant="destructive"
            onClick={() => onDelete({ client: c })}
          >
            <Trash2 /> Delete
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
            {p.editable && (
              <span className="flex">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Edit ${p.version}`}
                  title="Edit"
                  onClick={() => editVersion(p)}
                  disabled={loading}
                >
                  <Pencil />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Delete ${p.version}`}
                  title="Delete"
                  onClick={() => onDelete({ client: c, version: p })}
                >
                  <Trash2 />
                </Button>
              </span>
            )}
            {p.default ? (
              <Badge variant="success">
                <Check aria-hidden="true" /> Default
              </Badge>
            ) : (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onMakeDefault(p)}
              >
                Make default
              </Button>
            )}
          </div>
        ))}
      </CardRows>
    </>
  );
}

/* ───────────────────────── dialogs ───────────────────────── */

function DefaultDialog({
  target,
  current,
  onClose,
}: {
  target: ClientProfileSummary | null;
  current: ClientProfileSummary | null;
  onClose: () => void;
}) {
  const update = useUpdateConfig();
  const { data: presets } = usePresets();
  const { data: profiles } = useProfiles();
  const [keep, setKeep] = useState(false);
  useEffect(() => {
    if (target) setKeep(false);
  }, [target]);
  const change = defaultClientSwitch(target ?? undefined, presets, profiles);
  const onConfirm = async () => {
    if (!target) return;
    try {
      await update.mutateAsync({
        default_client: target.id,
        keep_clients: keep && !!change,
      });
      toast.success(`${clientLabel(target)} is now the default`);
      onClose();
    } catch (e) {
      toast.error(errorMessage(e, "Could not change the default client"));
    }
  };
  const fmt = (p: ClientProfileSummary | null) => (p ? clientLabel(p) : "—");
  const shown = useLast(target);
  return (
    <SaveConfirmDialog
      open={!!target}
      onOpenChange={(v) => !v && onClose()}
      title={`Make ${fmt(shown)} the default?`}
      description="Used by presets and torrents that don’t choose their own client."
      items={[{ key: "Default client", from: fmt(current), to: fmt(shown) }]}
      pending={update.isPending}
      confirmLabel="Make default"
      onConfirm={onConfirm}
    >
      {change && (
        <ExistingTorrentsChoice
          change={change}
          keep={keep}
          onChange={setKeep}
        />
      )}
    </SaveConfirmDialog>
  );
}

function DeleteDialog({
  target,
  onClose,
}: {
  target: DeleteTarget | null;
  onClose: () => void;
}) {
  const change = useChangeClient();
  const shown = useLast(target);
  if (!shown) return null;
  const { client, version } = shown;
  const name = version ? clientLabel(version) : client.name;
  const isLast = version && !client.hasBundled && client.variants.length === 1;
  const active = version
    ? version.default
    : client.variants.some((v) => v.default);
  const onConfirm = async () => {
    try {
      await change.mutateAsync(
        version
          ? {
              type: "deleteVersion",
              client: client.client,
              version: version.version,
            }
          : { type: "delete", client: client.client },
      );
      toast.success(`${name} deleted`);
    } catch (e) {
      toast.error(errorMessage(e, `Could not delete ${name}`));
    } finally {
      onClose();
    }
  };
  return (
    <Dialog open={!!target} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Delete {name}?</DialogTitle>
          <DialogDescription>
            {isLast && "This is its only version, so the client goes too. "}
            {active &&
              "It is the default client, so Deluge 2.2.0 becomes the default. "}
            Presets that use it go back to the default client, and torrents to
            their preset’s. The active ones stop and start again. This cannot be
            undone.
          </DialogDescription>
        </DialogHeader>

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={change.isPending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={onConfirm}
            disabled={change.isPending}
          >
            {change.isPending
              ? "Deleting…"
              : version
                ? "Delete version"
                : "Delete client"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ViewSourceDialog({
  client,
  onClose,
}: {
  client: Client | null;
  onClose: () => void;
}) {
  const shown = useLast(client);
  const q = useClientSource(shown?.client ?? null);
  return (
    <Dialog open={!!client} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{shown?.name}</DialogTitle>
          <DialogDescription>
            Built in and read-only. Add a version to change what differs, or
            duplicate the client to change everything.
          </DialogDescription>
        </DialogHeader>
        <CodeEditor
          aria-label="Client definition"
          value={
            q.isError
              ? `# ${errorMessage(q.error, "Could not load the client")}`
              : (q.data?.toml ?? "# Loading…")
          }
          className="h-[60svh]"
        />
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            Close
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
  const change = useChangeClient();
  const shown = useLast(target);
  const [version, setVersion] = useState("");
  // Null until edited: a copied User-Agent follows the version number until then.
  const [edited, setEdited] = useState<string | null>(null);
  // The version picked to start from, once it differs from the first one offered.
  const [picked, setPicked] = useState<{ version: string; toml: string }>();
  const [loadingBase, setLoadingBase] = useState(false);
  // Waits for an answer: closing, or the version to start from instead.
  const [discarding, setDiscarding] = useState<{ base?: string } | null>(null);

  const { reset } = change;
  useEffect(() => {
    if (!target) return;
    setVersion(target.version?.initial ?? "");
    setEdited(null);
    setPicked(undefined);
    reset();
  }, [target, reset]);

  if (!shown) return null;
  const base = shown.version?.base;
  const copiedFrom = picked?.version ?? base?.current;
  const original = picked?.toml ?? shown.toml;
  const number = version.trim();
  const toml =
    edited ??
    (copiedFrom && number ? renumber(original, copiedFrom, number) : original);
  const dirty =
    (edited !== null && edited !== original) ||
    version !== (shown.version?.initial ?? "");
  const askFirst = () => !change.isPending && setDiscarding({});
  const startFrom = async (version: string) => {
    if (!base) return;
    setLoadingBase(true);
    try {
      setPicked({ version, toml: await base.load(version) });
      setEdited(null);
      reset();
    } catch (e) {
      toast.error(errorMessage(e, `Could not load ${version}`));
    } finally {
      setLoadingBase(false);
    }
  };
  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await change.mutateAsync(shown.change(toml, number));
      toast.success("Saved");
      onClose();
    } catch {
      // Shown under the editor.
    }
  };

  return (
    <Dialog
      open={!!target}
      onOpenChange={(v) => !v && onClose()}
      dismissible={!dirty && !change.isPending}
      onBlockedClose={askFirst}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{shown.title}</DialogTitle>
          <DialogDescription>{shown.description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="grid gap-4">
          {shown.version && (
            <div className="flex gap-3">
              <div className="grid flex-1 gap-2 sm:max-w-48">
                <Label htmlFor="version">Version</Label>
                <Input
                  id="version"
                  value={version}
                  onChange={(e) => setVersion(e.target.value)}
                  placeholder={copiedFrom}
                  autoComplete="off"
                  spellCheck={false}
                  required
                  className="tabular-nums"
                />
              </div>
              {base && (
                <div className="grid flex-1 gap-2 sm:max-w-48">
                  <Label htmlFor="base">Start from</Label>
                  <NativeSelect
                    id="base"
                    value={copiedFrom}
                    disabled={loadingBase || change.isPending}
                    onChange={(e) => {
                      const next = e.currentTarget.value;
                      if (edited !== null && edited !== original)
                        setDiscarding({ base: next });
                      else startFrom(next);
                    }}
                    className="w-full tabular-nums"
                  >
                    {base.options.map((v) => (
                      <NativeSelectOption key={v} value={v}>
                        {v}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
              )}
            </div>
          )}
          <div className="grid gap-2">
            <Label htmlFor="toml">
              {shown.version ? "Settings (TOML)" : "Definition (TOML)"}
            </Label>
            <CodeEditor
              id="toml"
              value={toml}
              onChange={setEdited}
              aria-invalid={change.isError}
              aria-describedby={change.isError ? "toml-error" : undefined}
              className={shown.version ? "h-[34dvh]" : "h-[50dvh]"}
            />
          </div>
          {change.isError && (
            <FieldError
              id="toml-error"
              className="max-h-32 overflow-auto wrap-anywhere"
            >
              {errorMessage(change.error, "Could not save")}
            </FieldError>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              disabled={change.isPending}
              onClick={dirty ? askFirst : onClose}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                change.isPending ||
                loadingBase ||
                (shown.version ? !number : !toml.trim())
              }
            >
              {change.isPending ? "Saving…" : shown.submit}
            </Button>
          </DialogFooter>
        </form>
        <DiscardDialog
          open={!!discarding}
          description={
            discarding?.base
              ? `Starting from ${discarding.base} replaces the settings you edited.`
              : "Your edits are not saved."
          }
          onKeep={() => setDiscarding(null)}
          onDiscard={() => {
            setDiscarding(null);
            if (discarding?.base) startFrom(discarding.base);
            else onClose();
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

const TEMPLATE_TOML = `client = "my-client"
name = "My client"

[version."1.0.0"]
user_agent = "my-client/1.0.0"
query = "info_hash={infohash}&peer_id={peerid}&port={port}&uploaded={uploaded}&downloaded={downloaded}&left={left}&event={event}&numwant={numwant}&key={key}&compact=1"
numwant = 200
headers = [
    "User-Agent: {user_agent}",
    "Accept-Encoding: gzip",
]
peer_id = { prefix = "-MC1000-", random = "alphanumeric", renew = "on_stop" }
key = { random = "hex8", case = "upper", renew = "never" }
url_encoding = { unreserved = "-._~", hex = "lower" }

[version."1.1.0"]
inherits = "1.0.0"
user_agent = "my-client/1.1.0"
peer_id.prefix = "-MC1100-"
`;
