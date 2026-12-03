"use client";

import { Button } from "@/components/ui/button";

export function AnalysisErrorFallback({ onRetry }: { onRetry: () => void }) {
  return (
    <main className="mx-auto flex min-h-[50vh] max-w-3xl flex-col items-center justify-center px-6 text-center">
      <h1 className="text-lg font-semibold">Something went wrong</h1>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">
        The analysis page could not be displayed. Try loading it again.
      </p>
      <Button type="button" className="mt-5" onClick={onRetry}>
        Retry
      </Button>
    </main>
  );
}
