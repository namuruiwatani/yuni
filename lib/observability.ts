import {
  recordProviderCoverage,
  withCacheResult,
  type CoverageOutcome,
} from "@/lib/cache";
import { errorDetails, logger } from "@/lib/logger";
import type { ChainId } from "@/lib/chains";

type ObservedCacheOptions<T> = {
  cacheKey: string;
  endpoint: string;
  address: string;
  chain: ChainId;
  metric?: {
    provider: "bitquery" | "etherscan";
    operation: string;
    rowCount: (value: T) => number;
  };
  loader: () => Promise<T>;
};

export async function withObservedCache<T>({
  cacheKey,
  endpoint,
  address,
  chain,
  metric,
  loader,
}: ObservedCacheOptions<T>): Promise<T> {
  const startedAt = performance.now();
  let cacheStatus = "UNKNOWN";

  try {
    const result = await withCacheResult(
      cacheKey,
      loader,
      undefined,
      (status) => {
        cacheStatus = status;
      },
    );
    cacheStatus = result.status;
    if (metric && cacheStatus === "MISS") {
      const rows = Math.max(0, metric.rowCount(result.value));
      reportCoverage(metric, chain, rows === 0 ? "empty" : "success", rows);
    }
    logger.info(
      {
        endpoint,
        address,
        chain,
        duration_ms: Math.round(performance.now() - startedAt),
        cache_status: cacheStatus,
      },
      "provider_request_complete",
    );
    return result.value;
  } catch (error) {
    if (metric && cacheStatus === "MISS") {
      reportCoverage(metric, chain, "error", 0);
    }
    logger.error(
      {
        endpoint,
        address,
        chain,
        duration_ms: Math.round(performance.now() - startedAt),
        cache_status: cacheStatus,
        error: errorDetails(error),
      },
      "provider_request_failed",
    );
    throw error;
  }
}

function reportCoverage(
  metric: Pick<
    NonNullable<ObservedCacheOptions<unknown>["metric"]>,
    "provider" | "operation"
  >,
  chain: ChainId,
  outcome: CoverageOutcome,
  rows: number,
) {
  void recordProviderCoverage(
    { provider: metric.provider, operation: metric.operation, chain },
    outcome,
    rows,
  ).catch((error) => {
    logger.warn(
      { chain, operation: metric.operation, error: errorDetails(error) },
      "provider_coverage_metric_failed",
    );
  });
}
