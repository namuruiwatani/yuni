export const TOKEN_ANALYSIS_WINDOWS = {
  "1h": { label: "1 hour", hours: 1 },
  "6h": { label: "6 hours", hours: 6 },
  "24h": { label: "24 hours", hours: 24 },
  "7d": { label: "7 days", hours: 24 * 7 },
} as const;

export type TokenAnalysisWindow = keyof typeof TOKEN_ANALYSIS_WINDOWS;
export const DEFAULT_TOKEN_ANALYSIS_WINDOW: TokenAnalysisWindow = "24h";

export function parseTokenAnalysisWindow(
  value: unknown,
): TokenAnalysisWindow | null {
  return typeof value === "string" &&
    Object.hasOwn(TOKEN_ANALYSIS_WINDOWS, value)
    ? (value as TokenAnalysisWindow)
    : null;
}

export function getDiscoverySince(
  window: TokenAnalysisWindow,
  nowMilliseconds = Date.now(),
): string {
  const hours = TOKEN_ANALYSIS_WINDOWS[window].hours;
  return new Date(nowMilliseconds - hours * 60 * 60 * 1000).toISOString();
}
