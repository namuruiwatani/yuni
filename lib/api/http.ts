export type ApiErrorCode =
  "rate_limit" | "timeout" | "http" | "provider" | "invalid_response";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: ApiErrorCode,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export async function fetchJson<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 10_000,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (response.status === 429)
      throw new ApiError("Provider rate limit exceeded", "rate_limit", 429);
    if (!response.ok)
      throw new ApiError(
        `Provider returned HTTP ${response.status}`,
        "http",
        response.status,
      );
    try {
      return (await response.json()) as T;
    } catch {
      throw new ApiError(
        "Provider returned invalid JSON",
        "invalid_response",
        response.status,
      );
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof Error && error.name === "AbortError")
      throw new ApiError("Provider request timed out", "timeout");
    throw new ApiError(
      error instanceof Error ? error.message : "Provider request failed",
      "http",
    );
  } finally {
    clearTimeout(timer);
  }
}
