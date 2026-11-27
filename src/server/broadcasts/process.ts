import "server-only";
import { and, asc, count, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { env } from "@/env";
import { batchAllowance } from "@/lib/broadcast-audience";
import { log } from "@/lib/log";
import { db } from "@/server/db/client";
import { emailBroadcast, emailBroadcastRecipient } from "@/server/db/schema";
import { sendAdminMessage } from "@/server/email/admin-message";
import { DEFAULT_TIME_ZONE, isWithinSendWindow, MAX_SEND_ATTEMPTS } from "@/server/nurture/schedule";
import { marketingBlockFor } from "./audience";

const LEASE_MS = 10 * 60_000;

type Broadcast = typeof emailBroadcast.$inferSelect;
type Recipient = typeof emailBroadcastRecipient.$inferSelect;
export type BroadcastRunResult = { reason?: "quiet_hours" | "daily_cap"; claimed: number; sent: number; skipped: number; failed: number; retried: number; completed: number };

export async function sentInLast24h(now: Date) {
  const [row] = await db
    .select({ n: count() })
    .from(emailBroadcastRecipient)
    .where(and(eq(emailBroadcastRecipient.status, "sent"), gt(emailBroadcastRecipient.sentAt, new Date(now.getTime() - 86_400_000))));
  return row?.n ?? 0;
}

async function releaseStale(now: Date) {
  await db
    .update(emailBroadcastRecipient)
    .set({ status: "queued", claimedAt: null })
    .where(and(eq(emailBroadcastRecipient.status, "sending"), lt(emailBroadcastRecipient.claimedAt, new Date(now.getTime() - LEASE_MS))));
}

async function claim(now: Date, size: number) {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ recipient: emailBroadcastRecipient })
      .from(emailBroadcastRecipient)
      .innerJoin(emailBroadcast, eq(emailBroadcast.id, emailBroadcastRecipient.broadcastId))
      .where(and(eq(emailBroadcastRecipient.status, "queued"), eq(emailBroadcast.status, "sending")))
      .orderBy(asc(emailBroadcastRecipient.createdAt))
      .limit(size)
      .for("update", { of: emailBroadcastRecipient, skipLocked: true });
    const ids = rows.map((r) => r.recipient.id);
    if (ids.length > 0) await tx.update(emailBroadcastRecipient).set({ status: "sending", claimedAt: now }).where(inArray(emailBroadcastRecipient.id, ids));
    return rows.map((r) => r.recipient);
  });
}

async function mark(id: string, patch: Partial<Recipient>) {
  await db.update(emailBroadcastRecipient).set(patch).where(eq(emailBroadcastRecipient.id, id));
}

async function deliver(broadcast: Broadcast, r: Recipient, now: Date): Promise<"sent" | "skipped" | "failed" | "retried"> {
  const blocked = await marketingBlockFor(r.email, r.userId);
  if (blocked) {
    await mark(r.id, { status: "skipped", error: blocked, claimedAt: null });
    return "skipped";
  }
  try {
    const result = await sendAdminMessage(
      { subject: broadcast.subject, preheader: broadcast.preheader, body: broadcast.body, ctaLabel: broadcast.ctaLabel, ctaUrl: broadcast.ctaUrl },
      { email: r.email, userId: r.userId, firstName: r.firstName },
      { category: "marketing", tag: `broadcast-${broadcast.id}`, sequence: "broadcast", template: `broadcast:${broadcast.id}`, withUnsubscribe: true },
    );
    if (result.status === "suppressed") {
      await mark(r.id, { status: "skipped", error: "suppressed", claimedAt: null });
      return "skipped";
    }
    await mark(r.id, { status: "sent", sentAt: now, error: null, claimedAt: null, attempts: r.attempts + 1 });
    return "sent";
  } catch (error) {
    const attempts = r.attempts + 1;
    const message = error instanceof Error ? error.message.slice(0, 500) : "send failed";
    log.error("broadcast send failed", { scope: "broadcast", broadcastId: broadcast.id, recipientId: r.id, attempts, err: error });
    if (attempts < MAX_SEND_ATTEMPTS) {
      await mark(r.id, { status: "queued", attempts, error: message, claimedAt: null });
      return "retried";
    }
    await mark(r.id, { status: "failed", attempts, error: message, claimedAt: null });
    return "failed";
  }
}

export async function completeFinishedBroadcasts(now: Date) {
  const done = await db
    .update(emailBroadcast)
    .set({ status: "completed", completedAt: now })
    .where(
      and(
        eq(emailBroadcast.status, "sending"),
        sql`not exists (select 1 from ${emailBroadcastRecipient} r where r.broadcast_id = ${emailBroadcast.id} and r.status in ('queued', 'sending'))`,
      ),
    )
    .returning({ id: emailBroadcast.id });
  return done.length;
}

export async function processBroadcastQueue({ now = new Date(), batchSize = env.BROADCAST_BATCH_SIZE, dailyCap = env.BROADCAST_DAILY_CAP, ignoreQuietHours = false } = {}): Promise<BroadcastRunResult> {
  const result: BroadcastRunResult = { claimed: 0, sent: 0, skipped: 0, failed: 0, retried: 0, completed: 0 };
  await releaseStale(now);
  if (!ignoreQuietHours && !isWithinSendWindow(now, DEFAULT_TIME_ZONE)) return { ...result, reason: "quiet_hours", completed: await completeFinishedBroadcasts(now) };
  const allowance = batchAllowance({ batchSize, dailyCap, sentLast24h: await sentInLast24h(now) });
  if (allowance === 0) return { ...result, reason: "daily_cap", completed: await completeFinishedBroadcasts(now) };

  const rows = await claim(now, allowance);
  result.claimed = rows.length;
  const ids = [...new Set(rows.map((r) => r.broadcastId))];
  const broadcasts = ids.length ? await db.select().from(emailBroadcast).where(inArray(emailBroadcast.id, ids)) : [];
  const byId = new Map(broadcasts.map((b) => [b.id, b]));
  for (const r of rows) {
    const broadcast = byId.get(r.broadcastId);
    if (!broadcast || broadcast.status !== "sending") {
      await mark(r.id, { status: "skipped", error: "cancelled", claimedAt: null });
      result.skipped++;
      continue;
    }
    result[await deliver(broadcast, r, now)]++;
  }
  result.completed = await completeFinishedBroadcasts(now);
  return result;
}
