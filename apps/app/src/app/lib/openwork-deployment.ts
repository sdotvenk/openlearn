
export type OpenWorkDeployment = "desktop" | "web";

function normalizeDeployment(value: string | undefined): OpenWorkDeployment {
  const normalized = value?.trim().toLowerCase();
  return normalized === "web" ? "web" : "desktop";
}

export function getOpenWorkDeployment(): OpenWorkDeployment {
  const envValue =
    typeof import.meta !== "undefined" && typeof import.meta.env?.VITE_OPENWORK_DEPLOYMENT === "string"
      ? import.meta.env.VITE_OPENWORK_DEPLOYMENT
      : undefined;

  return normalizeDeployment(envValue);
}

export function isWebDeployment(): boolean {
  return getOpenWorkDeployment() === "web";
}

export function isDesktopDeployment(): boolean {
  return getOpenWorkDeployment() === "desktop";
}

export const OPENWORK_SERVICES = ["cloud", "models", "connect", "computers", "analytics"] as const;

export type OpenWorkService = (typeof OPENWORK_SERVICES)[number];

export function parseOpenWorkServices(raw: unknown): ReadonlySet<OpenWorkService> {
  const names = String(raw ?? "").split(",").map((name) => name.trim().toLowerCase()).filter(Boolean);
  if (names.includes("all")) return new Set(OPENWORK_SERVICES);
  return new Set(OPENWORK_SERVICES.filter((service) => names.includes(service.toLowerCase())));
}

export function openWorkServiceEnabled(service: OpenWorkService): boolean {
  return parseOpenWorkServices(import.meta.env.VITE_OPENLEARN_OPENWORK_SERVICES).has(service);
}
