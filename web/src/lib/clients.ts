import type { ClientProfileSummary, Preset } from "@/lib/types";

type Profiles = ClientProfileSummary[] | undefined;

/** The preset's own client. Undefined if it has none, or pins one that no longer exists. */
export const pinnedClient = (preset: Preset | undefined, profiles: Profiles) =>
  profiles?.find((p) => p.id === preset?.policy.client_profile_id);

/** The client a preset announces as: its own, else the default one, as on the server. */
export const effectiveClient = (
  preset: Preset | undefined,
  profiles: Profiles,
) => pinnedClient(preset, profiles) ?? profiles?.find((p) => p.default);

export const clientLabel = (p: ClientProfileSummary) =>
  `${p.name} ${p.version}`;

/** The name of `client@version`, or the ID itself if that client is gone. */
export function labelOf(id: string, profiles: Profiles) {
  const p = profiles?.find((p) => p.id === id);
  return p ? clientLabel(p) : id;
}

/** A new client for a preset or for the default, and the torrents that would follow it. */
export interface ClientSwitch {
  from: ClientProfileSummary;
  to: ClientProfileSummary;
  torrents: number;
  active: number;
}

/** Null if no torrent would get another client. */
export function clientSwitch(
  from: ClientProfileSummary | undefined,
  to: ClientProfileSummary | undefined,
  presets: Preset[],
): ClientSwitch | null {
  const sum = (key: "follower_count" | "active_follower_count") =>
    presets.reduce((n, p) => n + p.rollup[key], 0);
  const torrents = sum("follower_count");
  if (!from || !to || from.id === to.id || !torrents) return null;
  return { from, to, torrents, active: sum("active_follower_count") };
}

/** A new default client. Presets with a client of their own don't follow it. */
export const defaultClientSwitch = (
  to: ClientProfileSummary | undefined,
  presets: Preset[] | undefined,
  profiles: Profiles,
) =>
  clientSwitch(
    profiles?.find((p) => p.default),
    to,
    (presets ?? []).filter((p) => !pinnedClient(p, profiles)),
  );

export interface Client {
  client: string;
  name: string;
  /** True if any user-owned (editable) variants are registered for this client. */
  editable: boolean;
  /** True if any bundled (read-only) variants are registered for this client. */
  hasBundled: boolean;
  /** Newest version first. */
  variants: ClientProfileSummary[];
}

export const compareVersions = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

export function groupByClient(list: ClientProfileSummary[]): Client[] {
  const map = new Map<string, ClientProfileSummary[]>();
  for (const p of list) {
    const arr = map.get(p.client) ?? [];
    arr.push(p);
    map.set(p.client, arr);
  }
  return [...map.entries()]
    .map(([client, variants]) => ({
      client,
      name: (variants.find((v) => !v.editable) ?? variants[0]).name,
      editable: variants.some((v) => v.editable),
      hasBundled: variants.some((v) => !v.editable),
      variants: variants.sort((a, b) => compareVersions(b.version, a.version)),
    }))
    .sort((a, b) => a.client.localeCompare(b.client));
}

/** Settings that inherit from version `from`, with that number in the User-Agent changed to `to`. */
export const renumber = (settings: string, from: string, to: string) =>
  settings.replace(
    new RegExp(
      `(?<=[/ ])${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w.])`,
      "g",
    ),
    () => to,
  );

/** A client file under a free name, so it can be saved next to the original. */
export const copyOfClient = (client: string, source: string) =>
  source
    .replace(/^client\s*=.*$/m, () => `client = "${client}-copy"`)
    .replace(/^(name\s*=\s*".*)"/m, '$1 copy"');
