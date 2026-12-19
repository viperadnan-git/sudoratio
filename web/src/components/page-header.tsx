export function PageHeader({
  title,
  description,
  children,
}: {
  title: React.ReactNode;
  description?: string;
  /** Page actions, right-aligned. */
  children?: React.ReactNode;
}) {
  return (
    <header className="mb-5 flex items-center justify-between gap-4 md:mb-6">
      <div className="min-w-0">
        <h1 className="flex items-center gap-3 text-3xl leading-tight font-medium md:text-4xl">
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
