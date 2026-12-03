import { withCacheResult } from "@/lib/cache";
import { errorDetails, logger } from "@/lib/logger";
import type { ChainId } from "@/lib/chains";

type ObservedCacheOptions<T> = {
  cacheKey: string;
  endpoint: string;
  address: string;
  chain: ChainId;
  loader: () => Promise<T>;
};

export async function withObservedCache<T>({
  cacheKey,
  endpoint,
  address,
  chain,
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
