import "server-only";
import { and, asc, desc, eq } from "drizzle-orm";
import OpenAI from "openai";
import type { ResponseInputItem } from "openai/resources/responses/responses";
import { env } from "@/env";
import type { Actor } from "@/server/actor";
import { db } from "@/server/db/client";
import { aiMessage, aiThread } from "@/server/db/schema";
import type { ViewerRole } from "@/server/viewer/viewer";
import { offlineReply } from "./offline";
import { systemPrompt } from "./prompt";
import { fallbackReply, hiccupNote, suggestionsFor, type CannedReply } from "./canned";
import { runScript, type ScriptReply } from "./scripts";
import { openAiToolSpecs, runTool, type ToolContext } from "./tools";
import type { AnswerSource, AssistantAction, PageContext, PendingAction, StoredPart, StreamEvent } from "./types";
import { log } from "@/lib/log";

export const MAX_INPUT_CHARS = 4000;
const MAX_TOOL_ROUNDS = 5;
const HISTORY_MESSAGES = 16;
const MAX_TOOL_OUTPUT_CHARS = 12_000;
const LLM_BUDGET_MS = 35_000;

export function roleOf(actor: Actor): ViewerRole {
  if (actor.orgRole === "driver") return "driver";
  if (actor.orgRole === "owner" || actor.orgRole === "dispatcher") return actor.orgRole;
  return "shipper";
}

export function aiConfigured() {
  return Boolean(env.OPENAI_API_KEY);
}

let client: OpenAI | null = null;
function openai() {
  client ??= new OpenAI({ apiKey: env.OPENAI_API_KEY, maxRetries: 1, timeout: 30_000 });
  return client;
}

function titleFrom(text: string) {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > 60 ? `${clean.slice(0, 57).trimEnd()}…` : clean || "New conversation";
}

async function ensureThread(actor: Actor, threadId: string | null, firstText: string) {
  if (threadId) {
    const [row] = await db.select().from(aiThread).where(and(eq(aiThread.id, threadId), eq(aiThread.userId, actor.userId))).limit(1);
    if (row) return { thread: row, created: false };
  }
  const [row] = await db.insert(aiThread).values({ userId: actor.userId, title: titleFrom(firstText) }).returning();
  return { thread: row!, created: true };
}

async function history(threadId: string): Promise<ResponseInputItem[]> {
  const rows = await db.select().from(aiMessage).where(eq(aiMessage.threadId, threadId)).orderBy(desc(aiMessage.createdAt)).limit(HISTORY_MESSAGES);
  return rows.reverse().flatMap((row) => {
    const parts = row.parts as StoredPart[];
    const text = parts
      .map((p) => (p.type === "text" ? p.text : p.type === "action" ? (p.action.type === "card" ? `[Showed card: ${p.action.card.title}]` : `[Offered button: ${p.action.label}]`) : ""))
      .filter(Boolean)
      .join("\n");
    if (!text || row.role === "system") return [];
    return [{ role: row.role === "user" ? "user" : "assistant", content: text } as ResponseInputItem];
  });
}

async function lastPending(threadId: string): Promise<PendingAction | null> {
  const [row] = await db.select({ role: aiMessage.role, parts: aiMessage.parts }).from(aiMessage).where(eq(aiMessage.threadId, threadId)).orderBy(desc(aiMessage.createdAt)).limit(1);
  if (!row || row.role !== "assistant") return null;
  const meta = (row.parts as StoredPart[]).find((p) => p.type === "meta");
  return meta?.type === "meta" ? meta.pending : null;
}

function* words(text: string): Generator<StreamEvent> {
  for (const chunk of text.match(/\S+\s*/g) ?? []) yield { type: "text", delta: chunk };
}

async function* openAiReply(ctx: ToolContext, prior: ResponseInputItem[], text: string, page: PageContext | null, signal: AbortSignal, pending: StreamEvent[]): AsyncGenerator<StreamEvent> {
  const tools = openAiToolSpecs(ctx.role);
  const reasoningModel = /^(o\d|gpt-5)/.test(env.OPENAI_MODEL);
  const conversation: ResponseInputItem[] = [...prior, { role: "user", content: text }];
  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const stream = await openai().responses.create(
      {
        model: env.OPENAI_MODEL,
        instructions: systemPrompt(ctx.actor, ctx.role, page),
        input: conversation,
        tools: round === MAX_TOOL_ROUNDS ? [] : tools,
        stream: true,
        store: false,
        ...(reasoningModel ? { include: ["reasoning.encrypted_content" as const] } : {}),
        max_output_tokens: reasoningModel ? 4000 : 1200,
        user: ctx.actor.userId,
      },
      { signal },
    );
    let final: OpenAI.Responses.Response | null = null;
    for await (const event of stream) {
      if (event.type === "response.output_text.delta") {
        yield { type: "text", delta: event.delta };
      } else if (event.type === "response.completed" || event.type === "response.incomplete") {
        final = event.response;
      } else if (event.type === "response.failed") {
        throw new Error(event.response.error?.message ?? "The model request failed");
      } else if (event.type === "error") {
        throw new Error(event.message);
      }
    }
    const calls = (final?.output ?? []).filter((o): o is OpenAI.Responses.ResponseFunctionToolCall => o.type === "function_call");
    if (calls.length === 0) break;
    conversation.push(...(final?.output ?? []).filter((o) => o.type === "function_call" || o.type === "message" || o.type === "reasoning").map((o) => o as ResponseInputItem));
    for (const call of calls) {
      let args: unknown = {};
      try {
        args = JSON.parse(call.arguments || "{}");
      } catch {
        args = {};
      }
      const { label, result } = await runTool(ctx, call.name, args);
      yield { type: "tool", name: call.name, label };
      while (pending.length) yield pending.shift()!;
      conversation.push({ type: "function_call_output", call_id: call.call_id, output: JSON.stringify(result).slice(0, MAX_TOOL_OUTPUT_CHARS) });
    }
  }
}

function cannedEvents(reply: CannedReply): StreamEvent[] {
  return [
    ...words(reply.text),
    ...reply.replies.map((r) => ({ type: "action" as const, action: { type: "reply" as const, label: r.label, text: r.text } })),
    ...reply.links.map((l) => ({ type: "action" as const, action: { type: "navigate" as const, href: l.href, label: l.label } })),
  ];
}

export async function* runAssistant(input: { actor: Actor; threadId: string | null; text: string; page: PageContext | null }): AsyncGenerator<StreamEvent> {
  const { actor, page } = input;
  const text = input.text.slice(0, MAX_INPUT_CHARS);
  const role = roleOf(actor);
  const started = Date.now();
  const name = actor.name.split(" ")[0] || "there";

  let thread: { id: string; title: string } | null = null;
  let prior: ResponseInputItem[] = [];
  let pendingBefore: PendingAction | null = null;
  try {
    const ensured = await ensureThread(actor, input.threadId, text);
    thread = ensured.thread;
    if (ensured.created) yield { type: "thread", threadId: thread.id, title: thread.title };
    else [prior, pendingBefore] = await Promise.all([history(thread.id), lastPending(thread.id)]);
    await db.insert(aiMessage).values({ threadId: thread.id, role: "user", parts: [{ type: "text", text }] satisfies StoredPart[] });
  } catch (error) {
    log.error("assistant thread unavailable", { scope: "ai", err: error });
  }

  const actions: AssistantAction[] = [];
  const toolParts: StoredPart[] = [];
  const pending: StreamEvent[] = [];
  const ctx: ToolContext = {
    actor,
    role,
    emit: (action) => {
      actions.push(action);
      pending.push({ type: "action", action });
    },
  };
  let answer = "";
  let source: AnswerSource = aiConfigured() ? "openai" : "offline";
  let intent = "llm";
  let pendingAfter: PendingAction | null = null;

  const track = (event: StreamEvent): StreamEvent => {
    if (event.type === "text") answer += event.delta;
    else if (event.type === "tool") toolParts.push({ type: "tool", name: event.name, summary: event.label });
    else if (event.type === "action" && !actions.includes(event.action)) actions.push(event.action);
    return event;
  };

  let scripted: ScriptReply | null = null;
  try {
    scripted = await runScript({ actor, role, page, now: new Date() }, text, pendingBefore);
  } catch (error) {
    log.error("assistant script failed", { scope: "ai", err: error });
  }

  if (scripted) {
    source = "script";
    intent = scripted.intent;
    pendingAfter = scripted.pending;
    for (const t of scripted.tools) yield track({ type: "tool", name: t.name, label: t.label });
    for (const event of words(scripted.text)) yield track(event);
    for (const action of scripted.actions) yield track({ type: "action", action });
  } else {
    let failed = false;
    if (aiConfigured()) {
      try {
        for await (const event of openAiReply(ctx, prior, text, page, AbortSignal.timeout(LLM_BUDGET_MS), pending)) {
          yield track(event);
          while (pending.length) yield track(pending.shift()!);
        }
      } catch (error) {
        failed = true;
        log.warn("assistant model failed, falling back", { scope: "ai", err: error, partial: answer.length > 0 });
      }
    }
    if (!answer.trim()) {
      if (aiConfigured()) intent = failed ? "fallback.model_error" : "fallback.model_empty";
      source = "offline";
      try {
        for await (const event of offlineReply(ctx, text, page)) {
          yield track(event);
          while (pending.length) yield track(pending.shift()!);
        }
      } catch (error) {
        log.warn("assistant offline reply failed", { scope: "ai", err: error });
      }
      if (!answer.trim()) {
        intent = "fallback.canned";
        for (const event of cannedEvents(fallbackReply(role, name))) yield track(event);
      }
    } else if (failed) {
      intent = "openai.partial";
      for (const event of words(`\n\n${hiccupNote()}`)) yield track(event);
      for (const s of suggestionsFor(role)) yield track({ type: "action", action: { type: "reply", label: s.label, text: s.text } });
    }
  }

  let messageId = `local-${Date.now().toString(36)}`;
  if (thread) {
    try {
      const parts: StoredPart[] = [
        ...toolParts,
        ...(answer ? [{ type: "text" as const, text: answer }] : []),
        ...actions.map((action) => ({ type: "action" as const, action })),
        { type: "meta", source, intent, pending: pendingAfter },
      ];
      const [saved] = await db.insert(aiMessage).values({ threadId: thread.id, role: "assistant", parts }).returning({ id: aiMessage.id });
      await db.update(aiThread).set({ updatedAt: new Date() }).where(eq(aiThread.id, thread.id));
      if (saved) messageId = saved.id;
    } catch (error) {
      log.error("assistant save failed", { scope: "ai", err: error });
    }
  }
  log.info("assistant answered", { scope: "ai", source, intent, userId: actor.userId, role, ms: Date.now() - started, awaitingConfirm: pendingAfter?.stage === "confirm" });
  yield { type: "done", messageId, offline: !aiConfigured() && source !== "script", source };
}

export async function listThreads(actor: Actor) {
  return db.select({ id: aiThread.id, title: aiThread.title, updatedAt: aiThread.updatedAt }).from(aiThread).where(eq(aiThread.userId, actor.userId)).orderBy(desc(aiThread.updatedAt)).limit(50);
}

export async function getThread(actor: Actor, threadId: string) {
  const [thread] = await db.select().from(aiThread).where(and(eq(aiThread.id, threadId), eq(aiThread.userId, actor.userId))).limit(1);
  if (!thread) return null;
  const messages = await db.select({ id: aiMessage.id, role: aiMessage.role, parts: aiMessage.parts, createdAt: aiMessage.createdAt }).from(aiMessage).where(eq(aiMessage.threadId, thread.id)).orderBy(asc(aiMessage.createdAt));
  return { thread, messages: messages.map((m) => ({ ...m, parts: (m.parts as StoredPart[]).filter((p) => p.type !== "meta") })) };
}

export async function deleteThread(actor: Actor, threadId: string) {
  await db.delete(aiThread).where(and(eq(aiThread.id, threadId), eq(aiThread.userId, actor.userId)));
}

export async function renameThread(actor: Actor, threadId: string, title: string) {
  await db.update(aiThread).set({ title: titleFrom(title) }).where(and(eq(aiThread.id, threadId), eq(aiThread.userId, actor.userId)));
}
