import { type ErrorComponentProps, Link } from "@tanstack/react-router";
import { FileQuestion, TriangleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { useTitle } from "@/hooks/use-title";
import { errorMessage } from "@/lib/api";

/** Shown in place of a page that failed to load or draw. */
export function ErrorPage({ error }: ErrorComponentProps) {
  useTitle("Error");
  return (
    <Empty role="alert" className="min-h-dvh">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <TriangleAlert aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>This page could not be shown</EmptyTitle>
        <EmptyDescription className="wrap-anywhere">
          {errorMessage(error, "Something went wrong")}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        {/* A reload also drops the cached data that may have caused this. */}
        <Button onClick={() => window.location.reload()}>Reload</Button>
      </EmptyContent>
    </Empty>
  );
}

export function NotFoundPage() {
  useTitle("Page not found");
  return (
    <Empty className="min-h-dvh">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FileQuestion aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Page not found</EmptyTitle>
        <EmptyDescription>There is nothing at this address.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild>
          <Link to="/">Go to torrents</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
