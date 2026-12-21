import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { type ClientSwitch, clientLabel } from "@/lib/clients";

/** Whether the torrents that follow a preset or the default client switch along with it. */
export function ExistingTorrentsChoice({
  change,
  keep,
  onChange,
}: {
  change: ClientSwitch;
  keep: boolean;
  onChange: (keep: boolean) => void;
}) {
  const { from, to, torrents, active } = change;
  const one = torrents === 1;
  const options = [
    {
      value: "switch",
      title: `Switch ${one ? "it" : "them"} to ${clientLabel(to)}`,
      description: active
        ? `${active === torrents ? (one ? "It stops and starts" : "They stop and start") : `The ${active} active ${active === 1 ? "one stops and starts" : "ones stop and start"}`} again as the new client. Your totals stay.`
        : `${one ? "It isn’t" : "None are"} active, so trackers see the new client at the next start.`,
    },
    {
      value: "keep",
      title: `Keep ${one ? "it" : "them"} on ${clientLabel(from)}`,
      description: `Only torrents you add from now on use ${clientLabel(to)}.`,
    },
  ];
  return (
    <FieldSet className="gap-3">
      <FieldLegend variant="label">
        {one
          ? "1 torrent follows this setting"
          : `${torrents} torrents follow this setting`}
      </FieldLegend>
      <RadioGroup
        value={keep ? "keep" : "switch"}
        onValueChange={(v) => onChange(v === "keep")}
      >
        {options.map((o) => (
          <FieldLabel
            key={o.value}
            htmlFor={`existing-${o.value}`}
            className="cursor-pointer has-[>[data-slot=field]]:rounded-2xl *:data-[slot=field]:px-4 *:data-[slot=field]:py-3"
          >
            <Field orientation="horizontal">
              <RadioGroupItem value={o.value} id={`existing-${o.value}`} />
              <FieldContent>
                <FieldTitle>{o.title}</FieldTitle>
                <FieldDescription>{o.description}</FieldDescription>
              </FieldContent>
            </Field>
          </FieldLabel>
        ))}
      </RadioGroup>
    </FieldSet>
  );
}
