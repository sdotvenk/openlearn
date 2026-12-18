import { openWorkServiceEnabled } from "./openwork-deployment";

export const DEFAULT_POSTHOG_KEY = "phc_4YnPTlDVYPjgwKvLuNxhbHjV5kadgvd7XLzVHWnCXAI";

export function resolvePosthogKey(raw: unknown, isDev: boolean, enabled = openWorkServiceEnabled("analytics")): string {
  if (!enabled) return "";
  if (typeof raw === "string") return raw.trim();
  return isDev ? "" : DEFAULT_POSTHOG_KEY;
}
