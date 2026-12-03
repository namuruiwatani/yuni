import { errorDetails, logger } from "@/lib/logger";
import { ApiError, fetchJson } from "@/lib/api/http";

export const runtime = "nodejs";

const BITQUERY_ENDPOINT = "https://streaming.bitquery.io/graphql";
const ETHERSCAN_ENDPOINT = "https://api.etherscan.io/v2/api";
const PROBE_TIMEOUT_MS = 3_000;
const HEALTH_ADDRESS = "0x0000000000000000000000000000000000000000";

type ProviderStatus = "up" | "down";
type HealthPayload = {
  status: "ok" | "degraded";
  providers: {
    bitquery: ProviderStatus;
    etherscan: ProviderStatus;
  };
};

async function probe(
  provider: "bitquery" | "etherscan",
  endpoint: string,
  run: () => Promise<void>,
): Promise<ProviderStatus> {
  const startedAt = performance.now();
  const fields = {
    provider,
    endpoint,
    address: HEALTH_ADDRESS,
    chain: "ethereum",
    cache_status: "BYPASS",
  };

  try {
    await run();
    logger.info(
      { ...fields, duration_ms: Math.round(performance.now() - startedAt) },
      "health_provider_up",
    );
    return "up";
  } catch (error) {
    logger.warn(
      {
        ...fields,
        duration_ms: Math.round(performance.now() - startedAt),
        error: errorDetails(error),
      },
      "health_provider_down",
    );
    return "down";
  }
}

async function checkBitquery(): Promise<void> {
  const apiKey = process.env.BITQUERY_API_KEY;
  if (!apiKey)
    throw new ApiError("BITQUERY_API_KEY is not configured", "provider");

  const payload = await fetchJson<{
    data?: { __typename?: string };
    errors?: Array<{ message?: string }>;
  }>(
    BITQUERY_ENDPOINT,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ query: "query YuniHealthCheck { __typename }" }),
    },
    PROBE_TIMEOUT_MS,
  );
  if (payload.errors?.length || !payload.data?.__typename) {
    throw new ApiError(
      "Bitquery health query returned an invalid response",
      "provider",
    );
  }
}

async function checkEtherscan(): Promise<void> {
  const apiKey = process.env.ETHERSCAN_API_KEY;
  if (!apiKey)
    throw new ApiError("ETHERSCAN_API_KEY is not configured", "provider");

  const url = new URL(ETHERSCAN_ENDPOINT);
  url.search = new URLSearchParams({
    chainid: "1",
    module: "account",
    action: "balance",
    address: HEALTH_ADDRESS,
    tag: "latest",
    apikey: apiKey,
  }).toString();

  const payload = await fetchJson<{
    status?: string;
    result?: string;
    message?: string;
  }>(url.toString(), {}, PROBE_TIMEOUT_MS);
  if (payload.status !== "1" || !/^\d+$/.test(payload.result ?? "")) {
    throw new ApiError(
      payload.message ?? "Etherscan health query failed",
      "provider",
    );
  }
}

export async function GET(): Promise<Response> {
  const startedAt = performance.now();
  const [bitquery, etherscan] = await Promise.all([
    probe("bitquery", `${BITQUERY_ENDPOINT}#YuniHealthCheck`, checkBitquery),
    probe(
      "etherscan",
      `${ETHERSCAN_ENDPOINT}?module=account&action=balance`,
      checkEtherscan,
    ),
  ]);
  const payload: HealthPayload = {
    status: bitquery === "up" && etherscan === "up" ? "ok" : "degraded",
    providers: { bitquery, etherscan },
  };
  const fields = {
    endpoint: "/api/health",
    address: HEALTH_ADDRESS,
    chain: "ethereum",
    duration_ms: Math.round(performance.now() - startedAt),
    cache_status: "BYPASS",
    providers: payload.providers,
    ...(payload.status === "degraded"
      ? { error: { message: "One or more providers are unavailable" } }
      : {}),
  };
  if (payload.status === "ok") {
    logger.info(fields, "health_check_complete");
  } else {
    logger.warn(fields, "health_check_degraded");
  }

  return Response.json(payload, {
    headers: { "Cache-Control": "no-store" },
  });
}
