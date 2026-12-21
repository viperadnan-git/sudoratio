import type { ClientProfileSummary, Preset } from "@/lib/types";

type Profiles = ClientProfileSummary[] | undefined;

/** The preset's own client. Undefined if it has none, or pins one that no longer exists. */
export const pinnedClient = (preset: Preset | undefined, profiles: Profiles) =>
  profiles?.find((p) => p.id === preset?.policy.client_profile_id);

/** The client a preset announces as: its own, else the active one, as on the server. */
export const effectiveClient = (
  preset: Preset | undefined,
  profiles: Profiles,
) => pinnedClient(preset, profiles) ?? profiles?.find((p) => p.active);

const NAMES: Record<string, string> = {
  biglybt: "BiglyBT",
  bittorrent: "BitTorrent",
  deluge: "Deluge",
  qbittorrent: "qBittorrent",
  rtorrent: "rTorrent",
  transmission: "Transmission",
  utorrent: "µTorrent",
};

/** A built-in client as its makers write it. Yours keep the name you gave them. */
export const clientName = (client: string) => NAMES[client] ?? client;

export const clientLabel = (p: ClientProfileSummary) =>
  `${clientName(p.client)} ${p.version}`;

export interface Client {
  client: string;
  /** True if any user-owned (editable) variants are registered for this client. */
  editable: boolean;
  /** True if any bundled (read-only) variants are registered for this client. */
  hasBundled: boolean;
  /** Newest version first. */
  variants: ClientProfileSummary[];
}

/** Transmission writes 4.0.5 as 4.05, which would otherwise sort above 4.1. */
const spelledOut = (version: string) => version.replace(/\.0(?=\d)/g, ".0.");

export const compareVersions = (a: string, b: string) =>
  spelledOut(a).localeCompare(spelledOut(b), undefined, {
    numeric: true,
    sensitivity: "base",
  });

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
      editable: variants.some((v) => v.editable),
      hasBundled: variants.some((v) => !v.editable),
      variants: variants.sort((a, b) => compareVersions(b.version, a.version)),
    }))
    .sort((a, b) => a.client.localeCompare(b.client));
}
