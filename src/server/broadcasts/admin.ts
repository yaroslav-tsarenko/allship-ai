import "server-only";
import { and, count, desc, eq, inArray, type SQL } from "drizzle-orm";
import type { AdminEmailContent } from "@/lib/admin-email-schema";
import type { BroadcastAudience } from "@/lib/broadcast-audience";
import { ADMIN_PAGE_SIZE } from "@/server/admin/queries";
import { db } from "@/server/db/client";
import { emailBroadcast, emailBroadcastRecipient, user } from "@/server/db/schema";
import { resolveAudience } from "./audience";

export const recipientStatuses = ["queued", "sending", "sent", "skipped", "failed"] as const;
export type RecipientStatus = (typeof recipientStatuses)[number];
export type RecipientCounts = Record<RecipientStatus, number> & { total: number };

const emptyCounts = (): RecipientCounts => ({ queued: 0, sending: 0, sent: 0, skipped: 0, failed: 0, total: 0 });

async function countsFor(ids: string[]) {
  const map = new Map<string, RecipientCounts>();
  if (ids.length === 0) return map;
  const rows = await db
    .select({ broadcastId: emailBroadcastRecipient.broadcastId, status: emailBroadcastRecipient.status, n: count() })
    .from(emailBroadcastRecipient)
    .where(inArray(emailBroadcastRecipient.broadcastId, ids))
    .groupBy(emailBroadcastRecipient.broadcastId, emailBroadcastRecipient.status);
  for (const r of rows) {
    const c = map.get(r.broadcastId) ?? emptyCounts();
    c[r.status] = Number(r.n);
    c.total += Number(r.n);
    map.set(r.broadcastId, c);
  }
  return map;
}

export async function listBroadcasts(limit = 50) {
  const rows = await db
    .select({ id: emailBroadcast.id, subject: emailBroadcast.subject, audience: emailBroadcast.audience, status: emailBroadcast.status, total: emailBroadcast.total, createdAt: emailBroadcast.createdAt, completedAt: emailBroadcast.completedAt, createdByName: user.name })
    .from(emailBroadcast)
    .leftJoin(user, eq(user.id, emailBroadcast.createdBy))
    .orderBy(desc(emailBroadcast.createdAt))
    .limit(limit);
  const counts = await countsFor(rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, counts: counts.get(r.id) ?? emptyCounts() }));
}

export async function getBroadcast(id: string, { status, page }: { status?: RecipientStatus; page: number }) {
  const [row] = await db
    .select({ broadcast: emailBroadcast, createdByName: user.name, createdByEmail: user.email })
    .from(emailBroadcast)
    .leftJoin(user, eq(user.id, emailBroadcast.createdBy))
    .where(eq(emailBroadcast.id, id))
    .limit(1);
  if (!row) return null;
  const where: SQL[] = [eq(emailBroadcastRecipient.broadcastId, id)];
  if (status) where.push(eq(emailBroadcastRecipient.status, status));
  const [recipients, [total], counts] = await Promise.all([
    db
      .select()
      .from(emailBroadcastRecipient)
      .where(and(...where))
      .orderBy(desc(emailBroadcastRecipient.updatedAt))
      .limit(ADMIN_PAGE_SIZE)
      .offset((page - 1) * ADMIN_PAGE_SIZE),
    db.select({ n: count() }).from(emailBroadcastRecipient).where(and(...where)),
    countsFor([id]),
  ]);
  const n = total?.n ?? 0;
  return { ...row, recipients, counts: counts.get(id) ?? emptyCounts(), page, total: n, pageCount: Math.max(1, Math.ceil(n / ADMIN_PAGE_SIZE)) };
}

export async function createBroadcast({ content, audience, customEmails, createdBy }: { content: AdminEmailContent; audience: BroadcastAudience; customEmails: string[]; createdBy: string }) {
  const { recipients, excluded } = await resolveAudience(audience, customEmails);
  if (recipients.length === 0) return { ok: false as const, excluded };
  const id = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(emailBroadcast)
      .values({
        subject: content.subject,
        preheader: content.preheader || null,
        body: content.body,
        ctaLabel: content.ctaLabel || null,
        ctaUrl: content.ctaUrl || null,
        audience,
        total: recipients.length,
        excluded,
        createdBy,
      })
      .returning({ id: emailBroadcast.id });
    const broadcastId = created!.id;
    for (let i = 0; i < recipients.length; i += 500) {
      await tx
        .insert(emailBroadcastRecipient)
        .values(recipients.slice(i, i + 500).map((r) => ({ broadcastId, email: r.email, userId: r.userId, firstName: r.firstName })))
        .onConflictDoNothing();
    }
    return broadcastId;
  });
  return { ok: true as const, id, total: recipients.length, excluded };
}

export async function cancelBroadcast(id: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx.update(emailBroadcast).set({ status: "cancelled", completedAt: new Date() }).where(and(eq(emailBroadcast.id, id), eq(emailBroadcast.status, "sending"))).returning({ id: emailBroadcast.id });
    if (!row) return null;
    const skipped = await tx
      .update(emailBroadcastRecipient)
      .set({ status: "skipped", error: "cancelled" })
      .where(and(eq(emailBroadcastRecipient.broadcastId, id), eq(emailBroadcastRecipient.status, "queued")))
      .returning({ id: emailBroadcastRecipient.id });
    return skipped.length;
  });
}
