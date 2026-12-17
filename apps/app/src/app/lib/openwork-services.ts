/**
 * OpenWork's hosted services. OpenLearn keeps the OpenWork code so upstream
 * merges stay clean, but ships every hosted service switched off. A build can
 * turn one back on with a comma-separated list, for example
 * `VITE_OPENLEARN_OPENWORK_SERVICES=cloud,models`, or `all`.
 *
 * - cloud: OpenWork Cloud, Den and Enterprise sign-in, organizations, and the
 *   deployment feature list fetched from OpenWork's servers.
 * - models: the OpenWork Models gateway, paid and free.
 * - connect: OpenWork Connect (hosted connectors and connect links).
 * - computers: remote computers, sandboxes, remote desktop and computer use.
 * - analytics: product analytics and error reporting sent to OpenWork.
 */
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
