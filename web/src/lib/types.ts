// All types are defined in schemas.ts and inferred here, no new types should be added here.

export type TorrentState = "downloading" | "seeding" | "queued" | "stopped";
export type StopReason = "user" | "upload_ratio" | "no_leechers" | "tiny_swarm";
export type AnnounceEvent = "none" | "started" | "stopped" | "completed";

export interface TrackersHttp {
  tiers: string[][];
}

export interface AnnounceHttpHeader {
  name: string;
  value: string;
}

export interface AnnounceRequestParams {
  port: number;
  uploaded: number;
  downloaded: number;
  left: number;
  event: AnnounceEvent;
}

export interface AnnounceRequestTrace {
  method: string;
  protocol: string;
  url: string;
  headers: AnnounceHttpHeader[];
  params: AnnounceRequestParams;
}

export interface AnnounceResponseTrace {
  status: number;
  headers: AnnounceHttpHeader[];
  body: unknown;
}

export interface AnnounceTrace {
  /** Position in the torrent's history; never changes. */
  seq: number;
  tracker_index: number;
  event: AnnounceEvent;
  announced_at: number;
  success: boolean;
  request: AnnounceRequestTrace;
  response: AnnounceResponseTrace;
  error_code?: string | null;
  error_message?: string | null;
}

export interface AnnouncesPage {
  items: AnnounceTrace[];
  total: number;
}

export interface Torrent {
  id: string;
  info_hash?: string | null;
  preset_id: string;
  /** The client it announces as, `client@version`. */
  client?: string | null;
  /** The client chosen for this torrent. Without one it follows its preset. */
  own_client?: string | null;
  name: string;
  size?: number | null;
  downloaded?: number | null;
  uploaded?: number | null;
  left?: number | null;
  download_speed?: number | null;
  upload_speed?: number | null;
  seeders?: number | null;
  leechers?: number | null;
  state: TorrentState;
  reason?: StopReason | null;
  download_before_seed: boolean;
  trackers: TrackersHttp;
  /** The one the next announce goes to. */
  current_tracker?: string | null;
  announce_interval?: number | null;
  min_announce_interval?: number | null;
  last_announced_at?: number | null;
  next_announce_at?: number | null;
  /** Until the download finishes, or the ratio target when seeding. Absent when stalled. */
  eta_secs?: number | null;
  /** Active, but every tracker keeps failing. It keeps retrying. */
  tracker_failing: boolean;
  announces?: AnnounceTrace[] | null;
  queue_position: number;
}

export interface TorrentsPage {
  items: Torrent[];
  total: number;
  offset: number;
  limit: number;
}

export interface TorrentActionResult {
  failed: { info_hash: string; code: string; message: string }[];
}

export interface ClientProfileSummary {
  id: string;
  client: string;
  version: string;
  /** Used by torrents that neither have a client nor get one from their preset. */
  default: boolean;
  name: string;
  editable: boolean;
}

/** Covers active and queued torrents. */
export interface Estimate {
  pending: number;
  stalled: number;
  /** Null when nothing is pending, or all of it is stalled. */
  first_secs: number | null;
  all_secs: number | null;
}

export interface SeedingStatus {
  running: boolean;
  upload_speed: number;
  download_speed: number;
  max_active_torrents: number;
  active_torrents: number;
  downloading_torrents: number;
  waiting_torrents: number;
  stopped_torrents: number;
  tracked_metainfo_torrents: number;
  attention_torrents: number;
  uploaded: number;
  downloaded: number;
  size: number;
  left: number;
  /** Missing from older servers, which the API URL setting can point at. */
  estimates?: { target: Estimate; download: Estimate };
}

export interface SystemUsage {
  /** `limited`: measured against a container limit instead of the whole host. */
  cpu: { percent: number; cores: number; limited: boolean };
  memory: { used: number; total: number; limited: boolean };
  disk: { used: number; total: number } | null;
}

// Form-shaped types (PresetPolicy, ConfigBody, etc.) are sourced from schemas.ts.
export type {
  ConfigBody,
  ConfigUpdate,
  PresetCreateBody,
  PresetPolicy,
  PresetPolicyUpdate,
  PresetUpdateBody,
} from "@/lib/schemas";

import type { PresetPolicy } from "@/lib/schemas";

export interface PresetRollup {
  torrent_count: number;
  active_count: number;
  queued_count: number;
  /** Torrents without a client of their own, and how many of them are active. */
  follower_count: number;
  active_follower_count: number;
  upload_speed_bps: number;
  download_speed_bps: number;
}

export interface Preset {
  id: string;
  name: string;
  color: string;
  is_default: boolean;
  policy: PresetPolicy;
  created_at_ms: number;
  updated_at_ms: number;
  /** Embedded rollup (lives next to the preset in /presets responses). */
  rollup: PresetRollup;
}

export interface ConnectivityFamily {
  reachable: boolean;
  public_ip: string | null;
  error: string | null;
}

export interface ConnectivityResponse {
  port: number;
  checked_at_ms: number;
  ipv4: ConnectivityFamily;
  ipv6: ConnectivityFamily;
  via: string;
}

export interface HealthStatus {
  ok: boolean;
  version: string;
}
