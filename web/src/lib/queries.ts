// TanStack Query hooks for every /api/v1/* route.

import {
  type QueryClient,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo } from "react";

import { api } from "@/lib/api";
import type {
  AnnouncesPage,
  ClientProfileSummary,
  ConfigBody,
  ConfigUpdate,
  ConnectivityResponse,
  HealthStatus,
  Preset,
  PresetCreateBody,
  PresetUpdateBody,
  SeedingStatus,
  SystemUsage,
  Torrent,
  TorrentActionResult,
  TorrentsPage,
} from "@/lib/types";

export const qk = {
  health: ["health"] as const,
  config: ["config"] as const,
  configDefaults: ["config", "defaults"] as const,
  profiles: ["profiles"] as const,
  stats: ["stats"] as const,
  system: ["system"] as const,
  torrents: (query: string) => ["torrents", { query }] as const,
  torrent: (infoHash: string) => ["torrents", infoHash] as const,
  announces: (infoHash: string) => ["torrents", infoHash, "announces"] as const,
  presets: ["presets"] as const,
};

export function invalidateTorrents(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: qk.stats });
  return qc.invalidateQueries({ queryKey: ["torrents"] });
}

export function invalidatePresets(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: qk.presets });
}

/** The server version this tab first saw, which its UI came from. */
let loadedVersion: string | undefined;

/** Whether the server now runs another version than the one this tab was loaded from. */
export function useServerUpdated() {
  return useQuery({
    queryKey: qk.health,
    queryFn: async () => {
      const health = await api<HealthStatus>("/api/v1/health");
      loadedVersion ??= health.version;
      return health;
    },
    refetchInterval: 60_000,
    select: (health) => health.version !== loadedVersion,
  });
}

export const configQuery = queryOptions({
  queryKey: qk.config,
  queryFn: () => api<ConfigBody>("/api/v1/config"),
});

export const useConfig = () => useQuery(configQuery);

export function fetchConfigDefaults(qc: QueryClient) {
  return qc.fetchQuery({
    queryKey: qk.configDefaults,
    queryFn: () => api<ConfigBody>("/api/v1/config/defaults"),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function fetchPresetDefaults(qc: QueryClient) {
  return qc.fetchQuery({
    queryKey: ["presets", "defaults"] as const,
    queryFn: () =>
      api<import("@/lib/types").PresetPolicy>("/api/v1/presets/defaults"),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function useCheckConnectivity() {
  return useMutation({
    mutationFn: (port?: number) =>
      api<ConnectivityResponse>("/api/v1/diagnostics/connectivity", {
        method: "POST",
        body: port != null ? { port } : {},
      }),
  });
}

export function useUpdateConfig() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: ConfigUpdate) =>
      api<ConfigBody>("/api/v1/config", { method: "PATCH", body: patch }),
    onSuccess: (data, patch) => {
      qc.setQueryData(qk.config, data);
      if (patch.default_client) {
        qc.invalidateQueries({ queryKey: qk.profiles });
        invalidatePresets(qc);
        invalidateTorrents(qc);
      }
    },
  });
}

export function useStats(presetId?: string | null) {
  const filterId = presetId && presetId !== "all" ? presetId : null;
  return useQuery({
    queryKey: filterId
      ? (["stats", { presetId: filterId }] as const)
      : qk.stats,
    queryFn: () => {
      const path = filterId
        ? `/api/v1/stats?preset_id=${encodeURIComponent(filterId)}`
        : "/api/v1/stats";
      return api<SeedingStatus>(path);
    },
    refetchInterval: 2_000,
    placeholderData: (prev) => prev,
  });
}

export function useSystemUsage(refetchInterval = 5_000) {
  return useQuery({
    queryKey: qk.system,
    queryFn: () => api<SystemUsage>("/api/v1/system"),
    refetchInterval,
  });
}

export type TorrentSort =
  | "name"
  | "state"
  | "size"
  | "ratio"
  | "upload_speed"
  | "download_speed"
  | "seeders"
  | "next_announce";

export interface TorrentsQuery {
  presetId: string;
  status: "all" | "active" | "queued" | "stopped" | "attention";
  search: string;
  sort: TorrentSort;
  desc: boolean;
  limit: number;
}

export function useTorrents(q: TorrentsQuery) {
  const params = new URLSearchParams({
    sort: q.sort,
    desc: String(q.desc),
    limit: String(q.limit),
  });
  if (q.presetId !== "all") params.set("preset_id", q.presetId);
  if (q.status !== "all") params.set("status", q.status);
  if (q.search.trim()) params.set("search", q.search.trim());
  const query = params.toString();
  return useQuery({
    queryKey: qk.torrents(query),
    // Typing in the search box drops the request for the previous letter.
    queryFn: ({ signal }) =>
      api<TorrentsPage>(`/api/v1/torrents?${query}`, { signal }),
    refetchInterval: 2_000,
    placeholderData: (prev) => prev,
  });
}

export function useTorrent(infoHash: string) {
  const qc = useQueryClient();
  return useQuery({
    // The list already holds the torrent, so the sheet opens at its final size.
    placeholderData: () =>
      qc
        .getQueriesData<{ items?: Torrent[] }>({ queryKey: ["torrents"] })
        .flatMap(([, data]) => data?.items ?? [])
        .find((t) => t.id === infoHash),
    queryKey: qk.torrent(infoHash),
    queryFn: () => api<Torrent>(`/api/v1/torrents/${infoHash}`),
    refetchInterval: 2_000,
  });
}

const ANNOUNCES_PAGE_SIZE = 50;
/** Past this many newer announces, reload instead of polling an ever longer list. */
const MAX_NEWER = 100;

/**
 * Announce history, newest first. Saved announces never change, so loaded pages are kept
 * and only what came after them is polled.
 */
export function useTorrentAnnounces(infoHash: string) {
  const fetchPage = (query: string) =>
    api<AnnouncesPage>(`/api/v1/torrents/${infoHash}/announces?${query}`);
  const history = useInfiniteQuery({
    queryKey: qk.announces(infoHash),
    initialPageParam: null as number | null,
    queryFn: ({ pageParam }) =>
      fetchPage(
        `limit=${ANNOUNCES_PAGE_SIZE}${pageParam === null ? "" : `&before=${pageParam}`}`,
      ),
    getNextPageParam: (last) =>
      last.items.length < ANNOUNCES_PAGE_SIZE
        ? undefined
        : last.items[last.items.length - 1].seq,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const pages = history.data?.pages;
  const newest = pages?.[0].items[0]?.seq ?? -1;
  const newer = useQuery({
    queryKey: [...qk.announces(infoHash), "after", newest],
    queryFn: () => fetchPage(`limit=${MAX_NEWER}&after=${newest}`),
    enabled: pages !== undefined,
    refetchInterval: 5_000,
  });
  const overflow = newer.data?.items.length === MAX_NEWER;
  const { refetch } = history;
  useEffect(() => {
    if (overflow) refetch();
  }, [overflow, refetch]);

  const items = useMemo(
    () => [
      ...(newer.data?.items ?? []),
      ...(pages ?? []).flatMap((p) => p.items),
    ],
    [newer.data, pages],
  );
  return {
    items,
    total: newer.data?.total ?? pages?.[0].total ?? 0,
    history,
  };
}

/** Adding many must not reload the list after each: call `invalidateTorrents` when done. */
export function useAddTorrent() {
  return useMutation({
    mutationFn: ({
      file,
      downloadBeforeSeed,
      presetId,
      client,
    }: {
      file: File | Blob;
      downloadBeforeSeed: boolean;
      presetId?: string;
      /** `client@version`, or null to follow the preset. */
      client: string | null;
    }) => {
      const form = new FormData();
      form.append(
        "file",
        file,
        file instanceof File ? file.name : "torrent.torrent",
      );
      form.append(
        "download_before_seed",
        downloadBeforeSeed ? "true" : "false",
      );
      if (presetId) form.append("preset_id", presetId);
      if (client) form.append("client", client);
      return api<{ info_hash: string }>("/api/v1/torrents", {
        method: "POST",
        body: form,
        rawBody: true,
      });
    },
  });
}

export type TorrentAction =
  "pause" | "resume" | "delete" | "announce" | "preset" | "client";

export function useTorrentAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      kind,
      infoHashes,
      params,
    }: {
      kind: TorrentAction;
      infoHashes: string[];
      params?: Record<string, unknown>;
    }) =>
      api<TorrentActionResult>(`/api/v1/torrents/${kind}`, {
        method: "POST",
        body: { info_hashes: infoHashes, ...params },
      }),
    onSuccess: () => {
      invalidatePresets(qc);
      invalidateTorrents(qc);
    },
  });
}

export const presetsQuery = queryOptions({
  queryKey: qk.presets,
  queryFn: () => api<Preset[]>("/api/v1/presets"),
  // The poll interval: mounting another reader does not fetch again.
  staleTime: 5_000,
});

export function usePresets() {
  return useQuery({
    ...presetsQuery,
    refetchInterval: 5_000,
    placeholderData: (prev) => prev,
  });
}

export function useCreatePreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: PresetCreateBody) =>
      api<Preset>("/api/v1/presets", { method: "POST", body }),
    onSuccess: () => invalidatePresets(qc),
  });
}

export function useUpdatePreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: PresetUpdateBody }) =>
      api<Preset>(`/api/v1/presets/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: patch,
      }),
    onSuccess: () => {
      invalidatePresets(qc);
      invalidateTorrents(qc);
    },
  });
}

export function useDeletePreset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reassignTo }: { id: string; reassignTo?: string }) => {
      const params = new URLSearchParams();
      if (reassignTo) params.set("reassign_to", reassignTo);
      const qs = params.toString();
      return api(
        `/api/v1/presets/${encodeURIComponent(id)}${qs ? `?${qs}` : ""}`,
        { method: "DELETE" },
      );
    },
    onSuccess: () => {
      invalidatePresets(qc);
      invalidateTorrents(qc);
    },
  });
}

export function useProfiles() {
  return useQuery({
    queryKey: qk.profiles,
    queryFn: () => api<ClientProfileSummary[]>("/api/v1/clients"),
  });
}

const clientPath = (client: string) =>
  `/api/v1/clients/${encodeURIComponent(client)}`;
const versionPath = (client: string, version: string) =>
  `${clientPath(client)}/versions/${encodeURIComponent(version)}`;

export interface ClientVersion {
  version: string;
  /** TOML of the version, without its header. */
  settings: string;
}

export type ClientChange =
  | { type: "create"; toml: string }
  | { type: "replace"; client: string; toml: string }
  | { type: "delete"; client: string }
  | { type: "addVersion"; client: string; body: ClientVersion }
  | {
      type: "updateVersion";
      client: string;
      version: string;
      body: ClientVersion;
    }
  | { type: "deleteVersion"; client: string; version: string };

function sendClientChange(c: ClientChange) {
  switch (c.type) {
    case "create":
      return api("/api/v1/clients", { method: "POST", body: { toml: c.toml } });
    case "replace":
      return api(clientPath(c.client), {
        method: "PUT",
        body: { toml: c.toml },
      });
    case "delete":
      return api(clientPath(c.client), { method: "DELETE" });
    case "addVersion":
      return api(`${clientPath(c.client)}/versions`, {
        method: "POST",
        body: c.body,
      });
    case "updateVersion":
      return api(versionPath(c.client, c.version), {
        method: "PUT",
        body: c.body,
      });
    case "deleteVersion":
      return api(versionPath(c.client, c.version), { method: "DELETE" });
  }
}

export function useChangeClient() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: sendClientChange,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.profiles });
      qc.invalidateQueries({ queryKey: ["clients"] });
      // Whatever uses a version follows a new number and drops a deleted one.
      qc.invalidateQueries({ queryKey: qk.config });
      invalidatePresets(qc);
      invalidateTorrents(qc);
    },
  });
}

export const fetchClientVersion = (client: string, version: string) =>
  api<
    ClientVersion & {
      /** Settings for a new version that inherits from this one. */
      starter: string;
    }
  >(versionPath(client, version));

export interface ClientSource {
  client: string;
  toml: string;
}

export const clientSourceQuery = (client: string) =>
  queryOptions({
    queryKey: ["clients", client, "source"],
    queryFn: () => api<ClientSource>(`${clientPath(client)}/source`),
  });

export const useClientSource = (client: string | null) =>
  useQuery({ ...clientSourceQuery(client ?? ""), enabled: !!client });
