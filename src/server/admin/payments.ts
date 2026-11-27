import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { applyRefund, manualPaymentBlocker, type PaymentStatus } from "@/features/admin/load-admin";
import { ActionError } from "@/server/actions/safe-action";
import { assertAdmin, type Actor } from "@/server/actor";
import { db } from "@/server/db/client";
import { auditLog, bid, ledgerEntry, load, loadEvent, organization, payment, payout, user } from "@/server/db/schema";
import { markPaymentSucceeded } from "@/server/payments/escrow";

export async function getPaymentDetail(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const shipper = alias(user, "shipper");
  const [row] = await db
    .select({ payment, publicId: load.publicId, loadTitle: load.title, loadStatus: load.status, loadId: load.id, acceptedBidId: load.acceptedBidId, bidStatus: bid.status, shipperName: shipper.name, shipperEmail: shipper.email, bidCents: bid.amountCents, carrierOrgId: bid.carrierOrgId, carrierName: organization.name })
    .from(payment)
    .innerJoin(load, eq(load.id, payment.loadId))
    .innerJoin(shipper, eq(shipper.id, payment.shipperId))
    .innerJoin(bid, eq(bid.id, payment.bidId))
    .leftJoin(organization, eq(organization.id, bid.carrierOrgId))
    .where(eq(payment.id, id))
    .limit(1);
  if (!row) return null;
  const payouts = await db.select().from(payout).where(eq(payout.paymentId, id));
  const refs = [
    and(inArray(ledgerEntry.refType, ["payment", "manual_refund"]), eq(ledgerEntry.refId, id)),
    ...payouts.map((po) => and(eq(ledgerEntry.refType, "payout"), eq(ledgerEntry.refId, po.id))),
    ...payouts.map((po) => and(eq(ledgerEntry.refType, "transfer"), inArray(ledgerEntry.refId, [po.id, ...(po.stripeTransferId ? [po.stripeTransferId] : [])]))),
  ];
  const actor = alias(user, "actor");
  const [ledger, audit] = await Promise.all([
    db.select().from(ledgerEntry).where(or(...refs)).orderBy(asc(ledgerEntry.createdAt), asc(ledgerEntry.journalId)),
    db
      .select({ id: auditLog.id, action: auditLog.action, diff: auditLog.diff, createdAt: auditLog.createdAt, actorName: actor.name })
      .from(auditLog)
      .leftJoin(actor, eq(actor.id, auditLog.actorId))
      .where(and(eq(auditLog.entity, "payment"), eq(auditLog.entityId, id)))
      .orderBy(desc(auditLog.createdAt))
      .limit(50),
  ]);
  return { ...row, payouts, ledger, audit };
}

async function paymentOrThrow(id: string) {
  const [row] = await db.select().from(payment).where(eq(payment.id, id)).limit(1);
  if (!row) throw new ActionError("Payment not found.");
  return row;
}

export async function recordManualPayment(actor: Actor, paymentId: string, reason: string) {
  assertAdmin(actor);
  const p = await paymentOrThrow(paymentId);
  const [[l], [b]] = await Promise.all([
    db.select({ status: load.status, acceptedBidId: load.acceptedBidId }).from(load).where(eq(load.id, p.loadId)).limit(1),
    db.select({ status: bid.status }).from(bid).where(eq(bid.id, p.bidId)).limit(1),
  ]);
  const blocker = l && b ? manualPaymentBlocker(p, l, b.status) : "The load or bid for this payment is missing.";
  if (blocker) throw new ActionError(blocker);
  await markPaymentSucceeded({ paymentId: p.id });
  const after = await paymentOrThrow(paymentId);
  if (after.status !== "succeeded") throw new ActionError("The payment could not be marked as paid. Refresh and check its status.");
  await db.insert(loadEvent).values({ loadId: p.loadId, type: "manual_payment_recorded", actorId: actor.userId, payload: { paymentId: p.id, reason, amountCents: p.amountCents } });
  await db.insert(auditLog).values({ actorId: actor.userId, action: "payment.record_manual", entity: "payment", entityId: p.id, diff: { from: p.status, to: "succeeded", amountCents: p.amountCents, reason } });
}

export async function recordManualRefund(actor: Actor, paymentId: string, cents: number, reason: string) {
  assertAdmin(actor);
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(payment).where(eq(payment.id, paymentId)).limit(1).for("update");
    if (!p) throw new ActionError("Payment not found.");
    let next: ReturnType<typeof applyRefund>;
    try {
      next = applyRefund({ amountCents: p.amountCents, refundedCents: p.refundedCents, status: p.status as PaymentStatus }, cents);
    } catch (error) {
      throw new ActionError(error instanceof Error ? error.message : "Check the refund amount.");
    }
    await tx.update(payment).set(next).where(eq(payment.id, p.id));
    const journalId = randomUUID();
    const memo = `Manual refund: ${reason}`.slice(0, 500);
    await tx.insert(ledgerEntry).values([
      { journalId, account: "escrow", amountCents: -cents, refType: "manual_refund", refId: p.id, memo },
      { journalId, account: "refunds", amountCents: cents, refType: "manual_refund", refId: p.id, memo },
    ]);
    await tx.insert(loadEvent).values({ loadId: p.loadId, type: "manual_refund_recorded", actorId: actor.userId, payload: { paymentId: p.id, refundCents: cents, reason } });
    await tx.insert(auditLog).values({ actorId: actor.userId, action: "payment.record_refund", entity: "payment", entityId: p.id, diff: { from: p.status, to: next.status, refundCents: cents, refundedCents: next.refundedCents, journalId, reason } });
  });
}
