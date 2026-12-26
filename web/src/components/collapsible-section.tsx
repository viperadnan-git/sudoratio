import { ChevronDown } from "lucide-react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

/** Settings kept out of sight inside a card. `badge` tells what they are set to while closed. */
export function CollapsibleSection({
  title,
  description,
  badge,
  children,
}: {
  title: string;
  description: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Collapsible>
      <h2>
        <CollapsibleTrigger className="group flex w-full items-center gap-3 px-4 py-5 text-left transition-colors hover:bg-muted/60 -outline-offset-2 md:px-5">
          <span className="min-w-0 flex-1 space-y-1">
            <span className="block text-lg leading-snug font-medium">
              {title}
            </span>
            <span className="block text-pretty text-muted-foreground">
              {description}
            </span>
          </span>
          {badge}
          <ChevronDown
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180"
          />
        </CollapsibleTrigger>
      </h2>
      <CollapsibleContent className="border-t px-4 py-4 md:px-5">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}
