// Reusable policy-fields group. Bound via `withFieldGroup` to a sub-tree of any
// form whose shape contains `policy: PresetPolicy`.
//
// Usage:
//   <PresetPolicyFields form={form} fields="policy" />

import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardRows,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { withFieldGroup } from "@/lib/form-hook";
import { fmtSpeed } from "@/lib/format";
import { DEFAULT_POLICY, type PresetPolicy } from "@/lib/schemas";

export const PresetPolicyFields = withFieldGroup({
  defaultValues: DEFAULT_POLICY,
  render: function Render({ group }) {
    return (
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Section
          title="Speed"
          description="Each active torrent gets a random speed in this range."
        >
          <RangeRow
            label="Upload"
            min={
              <group.AppField name="min_upload_speed">
                {(field) => (
                  <field.NumberInput min={0} ariaLabel="Minimum upload speed" />
                )}
              </group.AppField>
            }
            max={
              <group.AppField name="max_upload_speed">
                {(field) => (
                  <field.NumberInput min={0} ariaLabel="Maximum upload speed" />
                )}
              </group.AppField>
            }
          />
          <RangeRow
            label="Download"
            min={
              <group.AppField name="min_download_speed">
                {(field) => (
                  <field.NumberInput
                    min={0}
                    ariaLabel="Minimum download speed"
                  />
                )}
              </group.AppField>
            }
            max={
              <group.AppField name="max_download_speed">
                {(field) => (
                  <field.NumberInput
                    min={0}
                    ariaLabel="Maximum download speed"
                  />
                )}
              </group.AppField>
            }
          />
        </Section>

        <group.Subscribe selector={(s) => s.values}>
          {(policy) => <AggregateCeiling policy={policy} />}
        </group.Subscribe>

        <Card bleed className="py-0 lg:col-span-2">
          <CardRows className="mb-0 border-t-0">
            <group.AppField name="client_profile_id">
              {(field) => <field.ClientProfileField />}
            </group.AppField>
            <group.AppField name="proxy">
              {(field) => <field.ProxyField />}
            </group.AppField>
          </CardRows>
        </Card>

        <Section
          title="Limits"
          description="When torrents run, and when they stop."
        >
          <group.AppField name="max_active_torrents">
            {(field) => (
              <field.NumberRow
                label="Active torrents"
                hint="The rest wait in the queue"
                min={1}
              />
            )}
          </group.AppField>
          <group.AppField name="upload_ratio_target">
            {(field) => (
              <field.NumberRow
                label="Ratio target"
                hint="Stops at this ratio. -1 turns it off"
                step="0.1"
              />
            )}
          </group.AppField>
          <group.AppField name="min_swarm_seeders_to_seed">
            {(field) => (
              <field.NumberRow
                label="Minimum seeders"
                hint="Pauses below this many. 0 turns it off"
                min={0}
              />
            )}
          </group.AppField>
        </Section>

        <Section
          title="Announce behaviour"
          description="Timing, and what to do when nobody is downloading."
        >
          <group.AppField name="pause_torrent_with_zero_leechers">
            {(field) => (
              <field.SwitchRow
                label="Pause without leechers"
                hint="Pauses when nobody is downloading"
              />
            )}
          </group.AppField>
          <group.AppField name="pause_torrent_with_zero_leechers_grace">
            {(field) => (
              <field.NumberRow
                label="Wait before pausing"
                hint="Seconds without leechers"
                min={0}
              />
            )}
          </group.AppField>
          <group.AppField name="max_announce_jitter">
            {(field) => (
              <field.NumberRow
                label="Announce jitter"
                hint="Random delay of up to this many seconds"
                min={0}
              />
            )}
          </group.AppField>
        </Section>
      </div>
    );
  },
});

export function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <Card bleed>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardRows>{children}</CardRows>
    </Card>
  );
}

function RangeRow({
  label,
  min,
  max,
}: {
  label: string;
  min: React.ReactNode;
  max: React.ReactNode;
}) {
  return (
    <div className="flex min-h-16 items-center justify-between gap-4 px-4 md:px-5 py-3">
      <div>
        <div className="font-medium">{label}</div>
        <div className="mt-0.5 text-xs text-muted-foreground">KB/s</div>
      </div>
      <div className="flex shrink-0 items-center gap-2 text-muted-foreground">
        {min}–{max}
      </div>
    </div>
  );
}

/* ────────────────────────── Aggregate ceiling ───────────────────────── */

const SCALE_MIN = 1;
const SCALE_MAX = 10000;
const logPct = (mbps: number) => {
  if (mbps <= SCALE_MIN) return 0;
  if (mbps >= SCALE_MAX) return 100;
  return (
    (Math.log10(mbps / SCALE_MIN) / Math.log10(SCALE_MAX / SCALE_MIN)) * 100
  );
};

const TIERS = [
  { mbps: 1, short: "1 Mbps" },
  { mbps: 10, short: "10" },
  { mbps: 100, short: "100" },
  { mbps: 1000, short: "1 Gbps" },
  { mbps: 10000, short: "10 Gbps" },
];

function fmtMbps(mbps: number): string {
  if (mbps >= 10000) return (mbps / 1000).toFixed(0);
  if (mbps >= 1000) return (mbps / 1000).toFixed(1);
  if (mbps >= 100) return mbps.toFixed(0);
  if (mbps >= 10) return mbps.toFixed(1);
  return mbps.toFixed(2);
}

function AggregateCeiling({ policy }: { policy: PresetPolicy }) {
  // Both are NaN while their field is empty.
  const speed = Math.max(0, policy.max_upload_speed || 0);
  const slots = Math.max(0, policy.max_active_torrents || 0);
  const aggKBps = speed * slots;
  const mbps = (aggKBps * 8) / 1000;

  const { fill, badge, verdict } =
    mbps > 10000
      ? {
          fill: "bg-destructive",
          badge: "destructive" as const,
          verdict: "Implausible",
        }
      : mbps > 1000
        ? { fill: "bg-warn", badge: "warn" as const, verdict: "Datacentre" }
        : mbps > 100
          ? { fill: "bg-warn", badge: "warn" as const, verdict: "Fast fibre" }
          : {
              fill: "bg-success",
              badge: "success" as const,
              verdict: "Home line",
            };

  return (
    <Card bleed>
      <CardHeader>
        <CardTitle>Plausibility</CardTitle>
        <CardDescription>
          The line you would need with every slot at full speed.
        </CardDescription>
        <CardAction>
          <Badge variant={badge}>{verdict}</Badge>
        </CardAction>
      </CardHeader>
      <CardContent>
        <div className="text-3xl leading-none tracking-tight tabular-nums">
          {fmtMbps(mbps)}{" "}
          <span className="text-base text-muted-foreground">
            {mbps >= 1000 ? "Gbps" : "Mbps"}
          </span>
        </div>
        <p className="mt-2 text-muted-foreground tabular-nums">
          {slots} × {fmtSpeed(speed * 1000)} = {fmtSpeed(aggKBps * 1000)}
        </p>
        <Progress
          className="mt-5 h-5"
          value={logPct(mbps)}
          indicatorClassName={fill}
          aria-label="Upload line needed"
          aria-valuetext={`${fmtMbps(mbps)} ${mbps >= 1000 ? "Gbps" : "Mbps"}`}
        />
        <div
          aria-hidden="true"
          className="mt-2 flex justify-between text-xs text-muted-foreground"
        >
          {TIERS.map((t) => (
            <span key={t.mbps}>{t.short}</span>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
