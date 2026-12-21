// Single source of truth for form-shaped types. All types are defined here and inferred in types.ts.

import { z } from "zod";

/** An emptied field holds NaN, which `z.number` turns down with this message. */
const number = () => z.number("Enter a number");
const whole = (min = 0) =>
  number().int("Enter a whole number").min(min, `Enter ${min} or more`);

/* ─────────────────────────── PresetPolicy ────────────────────────── */

export const presetPolicySchema = z.object({
  min_upload_speed: whole(),
  max_upload_speed: whole(),
  min_download_speed: whole(),
  max_download_speed: whole(),
  max_active_torrents: whole(1),
  upload_ratio_target: number(),
  pause_torrent_with_zero_leechers: z.boolean(),
  pause_torrent_with_zero_leechers_grace: whole(),
  min_swarm_seeders_to_seed: whole(),
  max_announce_jitter: whole(),
  client_profile_id: z.string().nullable(),
  proxy: z
    .string()
    .trim()
    .regex(
      /^(https?|socks4a?|socks5h?):\/\/([^/\s@]*@)?(\[[\da-f:.]+\]|[^/\s@:]+)(:\d{1,5})?\/?$/i,
      "Enter the address, like host:1080",
    )
    .nullable(),
});
export type PresetPolicy = z.infer<typeof presetPolicySchema>;

export const DEFAULT_POLICY: PresetPolicy = {
  min_upload_speed: 27,
  max_upload_speed: 183,
  min_download_speed: 800,
  max_download_speed: 1200,
  max_active_torrents: 5,
  upload_ratio_target: 3.0,
  pause_torrent_with_zero_leechers: false,
  pause_torrent_with_zero_leechers_grace: 10800,
  min_swarm_seeders_to_seed: 0,
  max_announce_jitter: 8,
  client_profile_id: null,
  proxy: null,
};

/* ─────────────────────────── Preset (form) ───────────────────────── */

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export const presetFormSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(64, "Name too long"),
  color: z.string().regex(HEX_RE, "Use #rrggbb"),
  policy: presetPolicySchema,
});
export type PresetForm = z.infer<typeof presetFormSchema>;

/* ─────────────────────────── EngineConfig ────────────────────────── */

export const configBodySchema = z.object({
  default_client: z.string(),
  announce_port: whole(1).max(65535, "Enter 65535 or less").nullable(),
  bandwidth_tick_ms: whole(1),
  max_concurrent_announces: whole(),
  http_tracker_connect_timeout_secs: whole().nullable(),
  http_tracker_request_timeout_secs: whole().nullable(),
  http_tracker_max_idle_per_host: whole().nullable(),
  http_tracker_max_redirects: whole().nullable(),
  http_tracker_tcp_keepalive_secs: whole().nullable(),
  http_tracker_pool_idle_timeout_secs: whole().nullable(),
});
export type ConfigBody = z.infer<typeof configBodySchema>;
/** With `keep_clients`, torrents keep the client they have when the change brings another. */
interface KeepClients {
  keep_clients?: boolean;
}
export type ConfigUpdate = Partial<ConfigBody> & KeepClients;

/* ─────────────────────── Preset wire payloads ───────────────────── */

export type PresetPolicyUpdate = Partial<PresetPolicy>;

export interface PresetUpdateBody extends KeepClients {
  name?: string;
  color?: string;
  policy?: PresetPolicyUpdate;
}

export interface PresetCreateBody {
  id?: string;
  name: string;
  color: string;
  policy?: PresetPolicy;
}

/* ─────────────────────────── Login ──────────────────────────────── */

export const loginSchema = z.object({
  password: z.string().min(1, "Password is required"),
});
export type LoginForm = z.infer<typeof loginSchema>;
