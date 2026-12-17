/**
 * OpenWork's hosted services, as seen by the local server. OpenLearn ships them
 * all switched off; `OPENLEARN_OPENWORK_SERVICES=cloud,models` (or `all`) turns
 * them back on. The app reads the same list from VITE_OPENLEARN_OPENWORK_SERVICES.
 */
export const OPENWORK_SERVICES = ["cloud", "models", "connect", "computers", "analytics"] as const;

export type OpenWorkService = (typeof OPENWORK_SERVICES)[number];

export function parseOpenWorkServices(raw: string | undefined): ReadonlySet<OpenWorkService> {
  const names = (raw ?? "").split(",").map((name) => name.trim().toLowerCase()).filter(Boolean);
  if (names.includes("all")) return new Set(OPENWORK_SERVICES);
  return new Set(OPENWORK_SERVICES.filter((service) => names.includes(service)));
}

export function openWorkServiceEnabled(
  service: OpenWorkService,
  environment: NodeJS.ProcessEnv = process.env,
): boolean {
  return parseOpenWorkServices(environment.OPENLEARN_OPENWORK_SERVICES ?? environment.VITE_OPENLEARN_OPENWORK_SERVICES).has(service);
}
