"use client";

import { AnalysisErrorFallback } from "@/components/analysis-error-fallback";

export default function AppError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <AnalysisErrorFallback onRetry={reset} />;
}
