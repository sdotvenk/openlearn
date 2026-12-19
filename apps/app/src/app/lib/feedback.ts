import { isDesktopRuntime } from "./runtime-env";

const ENV_APP_VERSION = String(import.meta.env.VITE_OPENWORK_APP_VERSION ?? "").trim();
const ENV_BUILD_SHA = String(import.meta.env.VITE_OPENWORK_BUILD_SHA ?? "").trim();

export const OPENLEARN_REPO_URL = "https://github.com/sdotvenk/openlearn";
export const OPENLEARN_ISSUES_URL = `${OPENLEARN_REPO_URL}/issues/new`;

type FeedbackUrlOptions = {
  kind?: "feedback" | "bug";
  deployment?: "desktop" | "web";
  appVersion?: string | null;
  buildSha?: string | null;
  openworkServerVersion?: string | null;
  opencodeVersion?: string | null;
};

type ClientOsContext = {
  osName?: string;
  osVersion?: string;
  platform?: string;
};

function parseClientOsContext(): ClientOsContext {
  if (typeof navigator === "undefined") return {};

  const platform =
    typeof (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
      ?.platform === "string"
      ? (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform?.trim() ?? ""
      : typeof navigator.platform === "string"
        ? navigator.platform.trim()
        : "";
  const userAgent =
    typeof navigator.userAgent === "string" ? navigator.userAgent : "";

  const macMatch = userAgent.match(/Mac OS X ([0-9_]+)/i);
  if (macMatch) {
    return {
      osName: "macOS",
      osVersion: macMatch[1]?.replace(/_/g, "."),
      platform,
    };
  }

  const windowsMatch = userAgent.match(/Windows NT ([0-9.]+)/i);
  if (windowsMatch) {
    const rawVersion = windowsMatch[1] ?? "";
    const mappedVersion =
      rawVersion === "10.0" ? "10/11" : rawVersion || undefined;
    return {
      osName: "Windows",
      osVersion: mappedVersion,
      platform,
    };
  }

  const iosMatch = userAgent.match(/(?:iPhone|iPad|iPod).*OS ([0-9_]+)/i);
  if (iosMatch) {
    return {
      osName: "iOS",
      osVersion: iosMatch[1]?.replace(/_/g, "."),
      platform,
    };
  }

  const androidMatch = userAgent.match(/Android ([0-9.]+)/i);
  if (androidMatch) {
    return {
      osName: "Android",
      osVersion: androidMatch[1],
      platform,
    };
  }

  if (/Linux/i.test(userAgent) || /Linux/i.test(platform)) {
    return {
      osName: "Linux",
      platform,
    };
  }

  return platform ? { platform } : {};
}

export function buildFeedbackUrl(options: FeedbackUrlOptions = {}): string {
  const url = new URL(OPENLEARN_ISSUES_URL);
  const osContext = parseClientOsContext();
  const deployment = options.deployment ?? (isDesktopRuntime() ? "desktop" : "web");
  const version = options.appVersion?.trim() || ENV_APP_VERSION;
  const buildSha = options.buildSha?.trim() ?? ENV_BUILD_SHA;
  const appVersion = deployment === "web"
    ? (buildSha ? `web@${buildSha}` : "")
    : (/^0\.0\.0(?:$|[-+])/.test(version) ? "" : version);
  const os = [osContext.osName, osContext.osVersion].filter(Boolean).join(" ") || osContext.platform || "";

  const context = [
    ["OpenLearn", appVersion || "dev"],
    ["Runs as", deployment],
    ["Server", options.openworkServerVersion?.trim() ?? ""],
    ["OpenCode", options.opencodeVersion?.trim() ?? ""],
    ["System", os],
  ].filter(([, value]) => value).map(([label, value]) => `- ${label}: ${value}`);

  if (options.kind === "bug") url.searchParams.set("labels", "bug");
  url.searchParams.set("body", `\n\n---\n${context.join("\n")}\n`);
  return url.toString();
}
