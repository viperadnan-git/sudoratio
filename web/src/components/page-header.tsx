import { useTitle } from "@/hooks/use-title";

export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  /** Page actions, right-aligned. */
  children?: React.ReactNode;
}) {
  useTitle(title);
  return (
    <header className="mb-5 flex items-center justify-between gap-4 md:mb-6">
      <div className="min-w-0">
        <h1 className="flex items-center gap-3 text-2xl leading-tight font-medium md:text-3xl">
          {title}
        </h1>
        {description && (
          <p className="mt-1 max-w-prose text-sm text-pretty text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {children}
    </header>
  );
}
