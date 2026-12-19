import { ArrowRight } from "lucide-react";

export interface DiffListItem {
  key: string;
  from: React.ReactNode;
  to: React.ReactNode;
}

export function DiffList({ items }: { items: DiffListItem[] }) {
  return (
    <div className="rounded-2xl bg-muted">
      <ul className="max-h-[min(50vh,24rem)] divide-y px-4 overflow-y-auto overscroll-contain scroll-fade">
        {items.map((it) => (
          <li
            key={it.key}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3"
          >
            <span className="text-muted-foreground">{it.key}</span>
            <span className="flex items-center gap-2 tabular-nums">
              <span className="text-muted-foreground line-through">
                {it.from}
              </span>
              <ArrowRight
                className="size-3.5 text-muted-foreground"
                aria-label="to"
              />
              <span className="font-medium">{it.to}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
