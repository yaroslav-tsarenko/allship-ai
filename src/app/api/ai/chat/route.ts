import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getActor } from "@/server/actor";
import { fallbackReply } from "@/server/ai/canned";
import { MAX_INPUT_CHARS, roleOf, runAssistant } from "@/server/ai/run";
import type { StreamEvent } from "@/server/ai/types";
import { getSession } from "@/server/auth/session";
import { consumeRateLimit } from "@/server/rate-limit";
import { log } from "@/lib/log";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const body = z.object({
  threadId: z.uuid().nullable().default(null),
  text: z.string().trim().min(1).max(MAX_INPUT_CHARS),
  reducedMotion: z.boolean().default(false),
  page: z.object({ path: z.string().max(200).regex(/^\/[\w\-/]*$/), title: z.string().max(120).optional(), publicId: z.string().regex(/^AS-[A-Z0-9]{4,10}$/).optional() }).nullable().default(null),
});

const headers = { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" };

function words(text: string): StreamEvent[] {
  return (text.match(/\S+\s*/g) ?? []).map((delta) => ({ type: "text" as const, delta }));
}

function ndjson(events: StreamEvent[]) {
  return new Response(events.map((e) => `${JSON.stringify(e)}\n`).join(""), { headers });
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Sign in to use the assistant." }, { status: 401 });
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== request.nextUrl.host) return NextResponse.json({ error: "Bad origin" }, { status: 403 });
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Write a message first." }, { status: 400 });
  const userId = session.user.id;
  const [burst, daily] = await Promise.all([consumeRateLimit(`ai:${userId}`, 20, 300), consumeRateLimit(`ai-day:${userId}`, 200, 86_400)]).catch((err) => {
    log.warn("assistant rate limit check failed", { scope: "ai", err });
    return [true, true];
  });
  if (!burst || !daily) {
    log.info("assistant answered", { scope: "ai", source: "script", intent: daily ? "rate_limited.burst" : "rate_limited.daily", userId });
    return ndjson([...words(daily ? "You're sending messages faster than I can keep up. Give me a minute, then send it again and I'll pick it right up." : "We've hit today's assistant limit for your account. It resets tomorrow. Your loads, bids and trips are all still available in the dashboard."), { type: "done", messageId: `local-${Date.now().toString(36)}`, offline: false, source: "script" }]);
  }

  const actor = await getActor(userId).catch(() => null);
  if (!actor) return NextResponse.json({ error: "Your account is not available." }, { status: 403 });
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of runAssistant({ actor, threadId: parsed.data.threadId, text: parsed.data.text, page: parsed.data.page, fast: parsed.data.reducedMotion })) {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        }
      } catch (error) {
        log.error("assistant stream failed", { scope: "ai", err: error });
        const fallback: StreamEvent[] = [...words(fallbackReply(roleOf(actor), actor.name.split(" ")[0] || "there").text), { type: "done", messageId: `local-${Date.now().toString(36)}`, offline: false, source: "script" }];
        for (const event of fallback) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers });
}
