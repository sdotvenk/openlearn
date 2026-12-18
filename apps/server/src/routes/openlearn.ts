import { z } from "zod";
import { ApiError } from "../errors.js";
import { readCourseManifest } from "../openlearn/course.js";
import { courseFromChat, courseFromChatSchema } from "../openlearn/course-from-chat.js";
import { recordActivity } from "../openlearn/preferences.js";
import { learnerProfileSchema, readLearnerProfile, writeLearnerProfile } from "../openlearn/profile.js";
import { studioToken } from "../openlearn/studio-host.js";
import {
  activityInputSchema,
  applyLearnerChange,
  completeHandoff,
  deviceReportSchema,
  handoffInputSchema,
  learnerChangeSchema,
  readCourseState,
  recordDeviceReport,
  saveHandoff,
  updateLearnerModel,
} from "../openlearn/course-state.js";
import type { ServerConfig, TokenScope, WorkspaceInfo } from "../types.js";
import { addRoute, type RequestContext, type Route } from "./registry.js";

interface RegisterOpenLearnRoutesOptions {
  routes: Route[];
  config: ServerConfig;
  jsonResponse: (data: unknown, status?: number) => Response;
  readJsonBody: (request: Request) => Promise<unknown>;
  ensureWritable: (config: ServerConfig) => void;
  requireClientScope: (ctx: RequestContext, required: TokenScope) => void;
  resolveWorkspaceWithoutBootstrap: (config: ServerConfig, id: string) => Promise<WorkspaceInfo>;
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError(400, "invalid_payload", "The request body is not valid.", {
      issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    });
  }
  return parsed.data;
}

export function registerOpenLearnRoutes(options: RegisterOpenLearnRoutesOptions): void {
  const { routes, config, jsonResponse, readJsonBody, ensureWritable, requireClientScope, resolveWorkspaceWithoutBootstrap } = options;

  const courseRoot = async (ctx: RequestContext): Promise<string> => {
    const workspace = await resolveWorkspaceWithoutBootstrap(config, ctx.params.id ?? "");
    if (!(await readCourseManifest(workspace.path).catch(() => null))) {
      throw new ApiError(404, "not_a_course", "This workspace is not an OpenLearn course.");
    }
    return workspace.path;
  };

  const writableCourseRoot = async (ctx: RequestContext): Promise<string> => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    return courseRoot(ctx);
  };

  addRoute(routes, "GET", "/workspace/:id/openlearn/studio", "client", async (ctx) => {
    await courseRoot(ctx);
    const id = ctx.params.id ?? "";
    return jsonResponse({ path: `/openlearn/studio/${encodeURIComponent(id)}`, hash: new URLSearchParams({ t: studioToken(config, id) }).toString() });
  });

  addRoute(routes, "POST", "/workspace/:id/openlearn/course-from-chat", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspaceWithoutBootstrap(config, ctx.params.id ?? "");
    const input = parseBody(courseFromChatSchema, await readJsonBody(ctx.request));
    try {
      return jsonResponse(await courseFromChat(config, workspace, input, ctx.request.signal), 201);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(400, "course_from_chat_failed", error instanceof Error ? error.message : String(error));
    }
  });

  addRoute(routes, "GET", "/openlearn/profile", "client", async () => {
    return jsonResponse({ profile: await readLearnerProfile() });
  });

  addRoute(routes, "PUT", "/openlearn/profile", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    return jsonResponse({ profile: await writeLearnerProfile(parseBody(learnerProfileSchema, await readJsonBody(ctx.request))) });
  });

  addRoute(routes, "GET", "/workspace/:id/openlearn/state", "client", async (ctx) => {
    return jsonResponse(await readCourseState(await courseRoot(ctx)));
  });

  addRoute(routes, "POST", "/workspace/:id/openlearn/context", "client", async (ctx) => {
    const root = await writableCourseRoot(ctx);
    return jsonResponse(await recordDeviceReport(root, parseBody(deviceReportSchema, await readJsonBody(ctx.request))));
  });

  addRoute(routes, "POST", "/workspace/:id/openlearn/activity", "client", async (ctx) => {
    const root = await writableCourseRoot(ctx);
    return jsonResponse(await recordActivity(root, parseBody(activityInputSchema, await readJsonBody(ctx.request))), 201);
  });

  addRoute(routes, "POST", "/workspace/:id/openlearn/learner", "client", async (ctx) => {
    const root = await writableCourseRoot(ctx);
    const change = parseBody(learnerChangeSchema, await readJsonBody(ctx.request));
    return jsonResponse(await updateLearnerModel(root, (model, now) => applyLearnerChange(model, change, now)));
  });

  addRoute(routes, "POST", "/workspace/:id/openlearn/handoffs", "client", async (ctx) => {
    const root = await writableCourseRoot(ctx);
    return jsonResponse(await saveHandoff(root, parseBody(handoffInputSchema, await readJsonBody(ctx.request))), 201);
  });

  addRoute(routes, "POST", "/workspace/:id/openlearn/handoffs/:handoffId/done", "client", async (ctx) => {
    const root = await writableCourseRoot(ctx);
    const done = await completeHandoff(root, ctx.params.handoffId ?? "");
    if (!done) throw new ApiError(404, "handoff_not_found", "That saved item does not exist.");
    return jsonResponse(done);
  });
}
