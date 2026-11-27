import "server-only";
import { and, asc, count, eq, ilike, or } from "drizzle-orm";
import { ADMIN_EDITABLE_STATUSES, adminLoadActions, deleteBlocker, loadDateIssues, reopenBlocker, type AdminLoadAction, type StopDates } from "@/features/admin/load-admin";
import { ActionError } from "@/server/actions/safe-action";
import { assertAdmin, type Actor } from "@/server/actor";
import { db } from "@/server/db/client";
import { auditLog, load, loadEvent, payment, payout, user } from "@/server/db/schema";
import { cancelLoad, transitionLoad } from "@/server/loads/service";
import { safely, stopEnrollments } from "@/server/nurture";
import { adminCompleteDelivered } from "@/server/trips/service";

function likeTerm(term: string) {
  return `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
}

export async function searchShippers(q: string) {
  const term = q.trim();
  if (term.length < 2) return [];
  return db
    .select({ id: user.id, name: user.name, email: user.email, hidden: user.hidden })
    .from(user)
    .where(and(eq(user.accountType, "shipper"), eq(user.banned, false), or(ilike(user.email, likeTerm(term)), ilike(user.name, likeTerm(term)))))
    .orderBy(asc(user.email))
    .limit(8);
}

async function loadOrThrow(loadId: string) {
  const [row] = await db.select().from(load).where(eq(load.id, loadId)).limit(1);
  if (!row) throw new ActionError("Load not found.");
  return row;
}

async function moneyState(loadId: string) {
  const [payments, [payoutRow]] = await Promise.all([
    db.select({ status: payment.status }).from(payment).where(eq(payment.loadId, loadId)),
    db.select({ n: count() }).from(payout).where(eq(payout.loadId, loadId)),
  ]);
  return { paymentStatuses: payments.map((p) => p.status), hasPayout: (payoutRow?.n ?? 0) > 0 };
}

export async function adminLoadState(loadId: string) {
  const row = await loadOrThrow(loadId);
  const money = await moneyState(loadId);
  return { actions: adminLoadActions(row.status, money), paymentCount: money.paymentStatuses.length, reopenBlocker: reopenBlocker(row.status, money) };
}

export type AdminLoadEdit = { title: string; notes: string | null; targetPriceCents: number | null; pickup: StopDates; dropoff: StopDates };

export async function adminUpdateLoad(actor: Actor, loadId: string, input: AdminLoadEdit) {
  assertAdmin(actor);
  const row = await loadOrThrow(loadId);
  if (!ADMIN_EDITABLE_STATUSES.includes(row.status)) throw new ActionError("Booked and finished loads can't be edited.");
  const issue = loadDateIssues(input.pickup, input.dropoff)[0];
  if (issue) throw new ActionError(issue.message);
  const pickup = { ...row.pickup, windowStart: input.pickup.windowStart, windowEnd: input.pickup.windowEnd || undefined };
  const dropoff = { ...row.dropoff, windowStart: input.dropoff.windowStart, windowEnd: input.dropoff.windowEnd || undefined };
  const before = { title: row.title, notes: (row.details.notes as string | null | undefined) ?? null, targetPriceCents: row.targetPriceCents, pickup: [row.pickup.windowStart, row.pickup.windowEnd ?? null], dropoff: [row.dropoff.windowStart, row.dropoff.windowEnd ?? null] };
  const after = { title: input.title, notes: input.notes, targetPriceCents: input.targetPriceCents, pickup: [pickup.windowStart, pickup.windowEnd ?? null], dropoff: [dropoff.windowStart, dropoff.windowEnd ?? null] };
  const changed = Object.keys(after).filter((k) => JSON.stringify(before[k as keyof typeof before]) !== JSON.stringify(after[k as keyof typeof after]));
  if (changed.length === 0) return { changed };
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(load)
      .set({ title: input.title, targetPriceCents: input.targetPriceCents, details: { ...row.details, notes: input.notes }, pickup, dropoff })
      .where(and(eq(load.id, row.id), eq(load.status, row.status)))
      .returning({ id: load.id });
    if (updated.length === 0) throw new ActionError("This load was just updated by someone else. Refresh and try again.");
    await tx.insert(loadEvent).values({ loadId: row.id, type: "admin_edited", actorId: actor.userId, payload: { fields: changed } });
    await tx.insert(auditLog).values({ actorId: actor.userId, action: "load.update", entity: "load", entityId: row.id, diff: { before, after, fields: changed } });
  });
  return { changed };
}

export async function adminChangeLoadStatus(actor: Actor, loadId: string, action: AdminLoadAction, reason: string) {
  assertAdmin(actor);
  const row = await loadOrThrow(loadId);
  const money = await moneyState(loadId);
  if (!adminLoadActions(row.status, money).includes(action)) {
    throw new ActionError(action === "reopen" ? (reopenBlocker(row.status, money) ?? "This load can't be reopened.") : `This load can't be ${action === "cancel" ? "cancelled" : "completed"} from its current status.`);
  }
  if (action === "cancel") {
    await cancelLoad(actor, row.id, reason);
  } else if (action === "complete") {
    await adminCompleteDelivered(actor, row.id);
  } else {
    const now = new Date();
    await db.transaction((tx) =>
      transitionLoad(
        tx,
        row,
        "open",
        { kind: "admin", userId: actor.userId },
        { publishedAt: now, biddingClosesAt: new Date(now.getTime() + row.biddingDays * 86_400_000), cancelledReason: null, acceptedBidId: null, carrierOrgId: null, driverId: null, assignedAt: null, publishOnVerify: false },
        { reason },
      ),
    );
  }
  await db.insert(auditLog).values({ actorId: actor.userId, action: `load.${action}`, entity: "load", entityId: row.id, diff: { from: row.status, reason } });
}

export async function adminDeleteLoad(actor: Actor, loadId: string, reason: string) {
  assertAdmin(actor);
  const row = await loadOrThrow(loadId);
  const [paid] = await db.select({ n: count() }).from(payment).where(eq(payment.loadId, row.id));
  const blocker = deleteBlocker(paid?.n ?? 0);
  if (blocker) throw new ActionError(blocker);
  await db.transaction(async (tx) => {
    await tx.delete(load).where(eq(load.id, row.id));
    await tx.insert(auditLog).values({
      actorId: actor.userId,
      action: "load.delete",
      entity: "load",
      entityId: row.id,
      diff: { reason, publicId: row.publicId, title: row.title, shipperId: row.shipperId, status: row.status, category: row.category },
    });
  });
  await safely("load deleted", () => stopEnrollments({ loadId: row.id }, "deleted"));
  return { publicId: row.publicId };
}
