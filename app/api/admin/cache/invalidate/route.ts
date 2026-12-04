import { checkAdminAuthorization } from "@/lib/admin-auth";
import { invalidateCache, parseCacheInvalidationScope } from "@/lib/cache";
import { errorDetails, logger } from "@/lib/logger";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  const authorization = checkAdminAuthorization(request);
  if (authorization !== "authorized") {
    return Response.json(
      {
        error:
          authorization === "not_configured"
            ? "Administrative access is not configured."
            : "Unauthorized.",
      },
      {
        status: authorization === "not_configured" ? 503 : 401,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json(
      { error: "Request body must be valid JSON." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const scope =
    payload && typeof payload === "object" && "scope" in payload
      ? parseCacheInvalidationScope(payload.scope)
      : null;
  if (!scope) {
    return Response.json(
      { error: "Invalid scope. Expected analysis, providers, or all." },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const deleted = await invalidateCache(scope);
    logger.info(
      { endpoint: "/api/admin/cache/invalidate", scope, deleted },
      "cache_invalidated",
    );
    return Response.json(
      { scope, deleted },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    logger.error(
      {
        endpoint: "/api/admin/cache/invalidate",
        scope,
        error: errorDetails(error),
      },
      "cache_invalidation_failed",
    );
    return Response.json(
      { error: "Cache invalidation could not be completed." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
