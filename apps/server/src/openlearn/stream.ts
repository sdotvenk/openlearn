import { toTranscriptMessage, type HeadlessThreadSnapshot } from "@openwork/headless-threads";
import { repairSpecAttributes, stripActiveContent } from "./book.js";

export type TurnSince = { messageCountBefore: number; messageId: string | null };

export function replySoFar(snapshot: HeadlessThreadSnapshot, since: TurnSince): string {
  const asked = since.messageId ? snapshot.messages.findIndex((message) => message.id === since.messageId) : -1;
  const start = asked >= 0 ? asked + 1 : since.messageCountBefore;
  const replies = snapshot.messages.slice(Math.max(0, start)).filter((message) => message.role === "assistant").map(toTranscriptMessage);
  return replies.filter((message) => message.text.trim()).at(-1)?.text ?? "";
}

const WHOLE = /^(ol-[a-z-]+|script|style|svg|table|canvas|math)$/;

export function finishedPart(html: string): string {
  const text = html.replace(/^\s*```(?:html)?\s*\n?/i, "").replace(/\n?```[\s\S]*$/, "").replace(/<[^>]*$/, "");
  const open: { tag: string; at: number }[] = [];
  for (const match of text.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(\/?)>/g)) {
    const tag = (match[2] ?? "").toLowerCase();
    if (!WHOLE.test(tag) || match[3]) continue;
    if (!match[1]) open.push({ tag, at: match.index ?? 0 });
    else {
      const index = open.map((entry) => entry.tag).lastIndexOf(tag);
      if (index >= 0) open.splice(index);
    }
  }
  const cut = open[0]?.at ?? text.length;
  return repairSpecAttributes(stripActiveContent(text.slice(0, cut).replace(/^[\s\S]*<body[^>]*>/i, "").trim()));
}

export function wantsStream(request: Request): boolean {
  return (request.headers.get("accept") ?? "").includes("application/x-ndjson");
}

export function ndjsonResponse<T>(run: (emit: (partial: string) => void, step: (text: string) => void) => Promise<T>): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const line = (value: unknown) => controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
      let last = "";
      let lastStep = "";
      try {
        const result = await run((partial) => {
          if (partial === last) return;
          last = partial;
          line({ type: "partial", text: partial });
        }, (text) => {
          if (!text || text === lastStep) return;
          lastStep = text;
          line({ type: "step", text });
        });
        line({ type: "done", result });
      } catch (error) {
        line({ type: "error", message: error instanceof Error ? error.message : String(error) });
      }
      controller.close();
    },
  });
  return new Response(body, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store", "x-accel-buffering": "no" } });
}
