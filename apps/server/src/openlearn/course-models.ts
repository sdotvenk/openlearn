import { z } from "zod";
import type { ServerConfig } from "../types.js";
import { readWorkspaceDefaultModel, writeWorkspaceDefaultModel, type WorkspaceDefaultModel } from "../workspace-default-model.js";

export type CourseModel = { providerID: string; providerName: string; modelID: string; name: string; variants: string[] };

const variantsSchema = z.record(z.string(), z.unknown()).optional().catch(undefined);

function variantNames(value: unknown): string[] {
  const parsed = variantsSchema.parse(value);
  return parsed ? Object.keys(parsed).slice(0, 12) : [];
}

const v1Schema = z.object({
  providers: z.array(z.object({
    id: z.string(),
    name: z.string().optional(),
    models: z.record(z.string(), z.object({ id: z.string().optional(), name: z.string().optional(), variants: z.unknown().optional() }).passthrough()),
  }).passthrough()),
}).passthrough();

const v2Entry = z.object({ providerID: z.string(), id: z.string(), name: z.string().optional(), providerName: z.string().optional(), variants: z.unknown().optional() }).passthrough();
const v2Schema = z.union([z.array(v2Entry), z.object({ data: z.array(v2Entry) }).passthrough()]).transform((value) => Array.isArray(value) ? value : value.data);

async function getJson(config: ServerConfig, path: string): Promise<unknown> {
  const response = await fetch(`http://127.0.0.1:${config.port}${path}`, { headers: { authorization: `Bearer ${config.token}` }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.json();
}

export async function listCourseModels(config: ServerConfig, workspaceId: string): Promise<CourseModel[]> {
  const base = `/workspace/${encodeURIComponent(workspaceId)}`;
  const v1 = await getJson(config, `${base}/opencode/config/providers`).then((value) => v1Schema.safeParse(value), () => null);
  if (v1?.success) {
    return v1.data.providers.flatMap((provider) => Object.entries(provider.models).map(([id, model]) => ({ providerID: provider.id, providerName: provider.name ?? provider.id, modelID: model.id ?? id, name: model.name ?? id, variants: variantNames(model.variants) })));
  }
  const v2 = v2Schema.safeParse(await getJson(config, `${base}/opencode2/api/model`));
  if (!v2.success) throw new Error("The engine did not list its models.");
  return v2.data.map((entry) => ({ providerID: entry.providerID, providerName: entry.providerName ?? entry.providerID, modelID: entry.id, name: entry.name ?? entry.id, variants: variantNames(entry.variants) }));
}

export async function courseModels(config: ServerConfig, workspaceId: string): Promise<{ current: WorkspaceDefaultModel | null; models: CourseModel[]; error?: string }> {
  const { model } = await readWorkspaceDefaultModel(config, workspaceId);
  try {
    return { current: model, models: await listCourseModels(config, workspaceId) };
  } catch (error) {
    return { current: model, models: [], error: error instanceof Error ? error.message : String(error) };
  }
}

export const setModelSchema = z.object({ providerID: z.string().trim().min(1).max(200), modelID: z.string().trim().min(1).max(200), variant: z.string().trim().min(1).max(200).optional() });

export async function setCourseModel(config: ServerConfig, workspaceId: string, input: unknown): Promise<WorkspaceDefaultModel | null> {
  const model = setModelSchema.parse(input);
  const known = await listCourseModels(config, workspaceId);
  const match = known.find((entry) => entry.providerID === model.providerID && entry.modelID === model.modelID);
  if (!match) throw new Error("That model is not connected in this workspace.");
  if (model.variant && !match.variants.includes(model.variant)) throw new Error("That model has no such effort.");
  return (await writeWorkspaceDefaultModel(config, workspaceId, model)).model;
}
