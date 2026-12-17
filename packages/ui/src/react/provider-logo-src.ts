const SIMPLE_ICON_SLUGS: Record<string, string> = {
  google: "googlegemini",
  "google-vertex": "googlecloud",
  "google-vertex-anthropic": "googlecloud",
  vertex: "googlecloud",
  gemini: "googlegemini",
  mistral: "mistralai",
  huggingface: "huggingface",
  xai: "x",
  azure: "microsoftazure",
  bedrock: "amazonwebservices",
  "amazon-bedrock": "amazonwebservices",
  vercel: "vercel",
  llama: "meta",
  meta: "meta",
};

const SIMPLE_ICON_MISSES = new Set([
  "openai",
  "azure",
  "microsoftazure",
  "azure-openai",
  "litellm",
  "truefoundry",
  "groq",
  "cohere",
  "together",
  "togetherai",
  "bedrock",
  "amazon-bedrock",
  "amazonwebservices",
  "fireworks",
  "opencode",
  "openwork",
]);

const PROVIDER_DOMAINS: Record<string, string> = {
  openai: "openai.com",
  anthropic: "anthropic.com",
  google: "ai.google",
  "google-vertex": "cloud.google.com",
  "google-vertex-anthropic": "cloud.google.com",
  vertex: "cloud.google.com",
  azure: "azure.microsoft.com",
  "azure-openai": "azure.microsoft.com",
  litellm: "litellm.ai",
  truefoundry: "truefoundry.com",
  bedrock: "aws.amazon.com",
  "amazon-bedrock": "aws.amazon.com",
  groq: "groq.com",
  cohere: "cohere.com",
  together: "together.ai",
  togetherai: "together.ai",
  fireworks: "fireworks.ai",
  mistral: "mistral.ai",
  deepseek: "deepseek.com",
  openrouter: "openrouter.ai",
  perplexity: "perplexity.ai",
  huggingface: "huggingface.co",
  ollama: "ollama.com",
  xai: "x.ai",
  opencode: "opencode.ai",
  openwork: "openworklabs.com",
  abacus: "abacus.ai",
};

function domainFromSlug(id: string): string | undefined {
  const dashed = id.match(/^(.+)-([a-z]{2,})$/);
  if (dashed) return `${dashed[1]}.${dashed[2]}`;
  const numeric = id.match(/^(\d+)(ai|com)$/);
  if (numeric) return `${numeric[1]}.${numeric[2]}`;
  return undefined;
}

function apexDomain(hostname: string) {
  const labels = hostname.split(".").filter(Boolean);
  return labels.length < 2 ? labels.join(".") : labels.slice(-2).join(".");
}

function faviconUrl(domain: string) {
  return `https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(domain)}`;
}

export function isOpaqueProviderId(normalizedId: string) {
  return !normalizedId || /^(lpr|ipr)_/i.test(normalizedId) || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(normalizedId);
}

/**
 * Ordered logo URLs for a provider. An id that already looks like a domain
 * ("302.ai") or a configured base URL both resolve through the favicon step,
 * which is what gives long-tail and custom providers a real mark.
 */
const NAMED_PROVIDER_FAMILIES = ["vertex", "gemini", "google"] as const;

export function providerFamilyFromName(name?: string | null) {
  const words: string[] = name?.trim().toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return NAMED_PROVIDER_FAMILIES.find((family) => words.includes(family));
}

export function providerLogoCandidates(input: {
  providerId?: string | null;
  providerName?: string | null;
  baseUrl?: string | null;
}): string[] {
  const rawId = input.providerId?.trim().toLowerCase() ?? "";
  const id = isOpaqueProviderId(rawId) ? providerFamilyFromName(input.providerName) ?? rawId : rawId;
  const candidates: string[] = [];

  if (!isOpaqueProviderId(id)) {
    const slug = SIMPLE_ICON_SLUGS[id] ?? id;
    if (!SIMPLE_ICON_MISSES.has(slug) && /^[a-z0-9]+$/.test(slug)) {
      candidates.push(`https://cdn.simpleicons.org/${slug}`);
    }

    const mapped = PROVIDER_DOMAINS[id] ?? (id.includes(".") ? apexDomain(id) : domainFromSlug(id));
    if (mapped) {
      candidates.push(faviconUrl(mapped));
    }
  }

  const baseUrl = input.baseUrl?.trim();
  if (baseUrl?.match(/^https?:\/\//i)) {
    try {
      candidates.push(faviconUrl(apexDomain(new URL(baseUrl).hostname)));
    } catch {
    }
  }

  return [...new Set(candidates)];
}

const MODELS_DEV_ALIASES: Record<string, string> = {
  "claude-agent": "anthropic",
  bedrock: "amazon-bedrock",
  "amazon-bedrock-mantle": "amazon-bedrock",
  "azure-openai": "azure",
  gemini: "google",
  vertex: "google-vertex",
  fireworks: "fireworks-ai",
  together: "togetherai",
};

const MODELS_DEV_NAME_FAMILIES: Array<[RegExp, string]> = [
  [/\bvertex\b/, "google-vertex"],
  [/\b(?:google|gemini)\b/, "google"],
  [/\b(?:aws|bedrock)\b/, "amazon-bedrock"],
  [/\bazure\b/, "azure"],
  [/\b(?:anthropic|claude)\b/, "anthropic"],
  [/\bopenai\b/, "openai"],
];

/**
 * The models.dev (OpenCode catalog) logo id for a provider, or null when
 * models.dev has none. An opaque runtime id resolves through its display name.
 */
export function modelsDevLogoId(
  input: { providerId?: string | null; providerName?: string | null },
  available: ReadonlySet<string>,
): string | null {
  const rawId = input.providerId?.trim().toLowerCase() ?? "";
  if (isOpaqueProviderId(rawId)) {
    const name = input.providerName?.trim().toLowerCase() ?? "";
    const family = MODELS_DEV_NAME_FAMILIES.find(([pattern]) => pattern.test(name))?.[1];
    return family && available.has(family) ? family : null;
  }
  const id = MODELS_DEV_ALIASES[rawId] ?? rawId;
  return available.has(id) ? id : null;
}
