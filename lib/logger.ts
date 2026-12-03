import pino from "pino";

const logger = pino({
  level:
    process.env.LOG_LEVEL ??
    (process.env.NODE_ENV === "test" ? "silent" : "info"),
  base: { service: "yuni" },
  redact: {
    paths: [
      "*.authorization",
      "*.apiKey",
      "*.token",
      "*.headers.authorization",
    ],
    censor: "[REDACTED]",
  },
});

export function errorDetails(error: unknown) {
  if (error instanceof Error) {
    const maybeApiError = error as Error & {
      code?: unknown;
      status?: unknown;
    };
    return {
      name: error.name,
      message: error.message,
      ...(typeof maybeApiError.code === "string"
        ? { code: maybeApiError.code }
        : {}),
      ...(typeof maybeApiError.status === "number"
        ? { status: maybeApiError.status }
        : {}),
    };
  }

  return { message: String(error) };
}

export { logger };
