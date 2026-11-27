import "server-only";
import { and, count, desc, eq, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/server/db/client";
import { auditLog, bid, carrierProfile, emailSend, emailSuppression, load, member, organization, payment, post, user } from "@/server/db/schema";

export type UserDeletionCounts = { loads: number; bids: number; payments: number; posts: number };

export async function userDeletionCounts(userId: string): Promise<UserDeletionCounts> {
  const [[loads], [bids], [payments], [posts]] = await Promise.all([
    db.select({ n: count() }).from(load).where(eq(load.shipperId, userId)),
    db.select({ n: count() }).from(bid).where(eq(bid.createdBy, userId)),
    db.select({ n: count() }).from(payment).where(eq(payment.shipperId, userId)),
    db.select({ n: count() }).from(post).where(eq(post.authorId, userId)),
  ]);
  return { loads: loads?.n ?? 0, bids: bids?.n ?? 0, payments: payments?.n ?? 0, posts: posts?.n ?? 0 };
}

export function deletionBlockedBy(counts: UserDeletionCounts) {
  const parts: string[] = [];
  const add = (n: number, one: string, many: string) => n > 0 && parts.push(`${n} ${n === 1 ? one : many}`);
  add(counts.loads, "load", "loads");
  add(counts.bids, "bid", "bids");
  add(counts.payments, "payment", "payments");
  add(counts.posts, "blog post", "blog posts");
  return parts;
}

export async function getUserDetail(userId: string) {
  const [row] = await db.select().from(user).where(eq(user.id, userId)).limit(1);
  if (!row) return null;
  const actor = alias(user, "actor");
  const [memberships, counts, [driverTrips], recentLoads, recentPayments, audit, emails, [suppression]] = await Promise.all([
    db
      .select({ orgId: organization.id, orgName: organization.name, role: member.role, joinedAt: member.createdAt, fmcsaStatus: carrierProfile.fmcsaStatus })
      .from(member)
      .innerJoin(organization, eq(organization.id, member.organizationId))
      .leftJoin(carrierProfile, eq(carrierProfile.orgId, organization.id))
      .where(eq(member.userId, userId))
      .orderBy(member.createdAt),
    userDeletionCounts(userId),
    db.select({ n: count() }).from(load).where(eq(load.driverId, userId)),
    db
      .select({ id: load.id, publicId: load.publicId, title: load.title, status: load.status, createdAt: load.createdAt })
      .from(load)
      .where(or(eq(load.shipperId, userId), eq(load.driverId, userId)))
      .orderBy(desc(load.createdAt))
      .limit(10),
    db
      .select({ id: payment.id, status: payment.status, amountCents: payment.amountCents, refundedCents: payment.refundedCents, createdAt: payment.createdAt, publicId: load.publicId })
      .from(payment)
      .innerJoin(load, eq(load.id, payment.loadId))
      .where(eq(payment.shipperId, userId))
      .orderBy(desc(payment.createdAt))
      .limit(10),
    db
      .select({ id: auditLog.id, action: auditLog.action, diff: auditLog.diff, createdAt: auditLog.createdAt, actorName: actor.name, actorEmail: actor.email })
      .from(auditLog)
      .leftJoin(actor, eq(actor.id, auditLog.actorId))
      .where(and(eq(auditLog.entity, "user"), eq(auditLog.entityId, userId)))
      .orderBy(desc(auditLog.createdAt))
      .limit(30),
    db
      .select({ id: emailSend.id, sequence: emailSend.sequence, subject: emailSend.subject, status: emailSend.status, error: emailSend.error, createdAt: emailSend.createdAt })
      .from(emailSend)
      .where(or(eq(emailSend.userId, userId), eq(emailSend.email, row.email.toLowerCase())))
      .orderBy(desc(emailSend.createdAt))
      .limit(10),
    db.select().from(emailSuppression).where(eq(emailSuppression.email, row.email.toLowerCase())).limit(1),
  ]);
  return { user: row, memberships, counts: { ...counts, driverTrips: driverTrips?.n ?? 0 }, recentLoads, recentPayments, audit, emails, suppression: suppression ?? null };
}
