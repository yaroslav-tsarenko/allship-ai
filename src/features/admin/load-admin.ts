import { formatUsd } from "@/lib/money";
import type { LoadStatus } from "@/server/db/schema/enums";
import { canTransition } from "@/server/loads/transitions";

export type AdminLoadAction = "cancel" | "reopen" | "complete";

export const ADMIN_EDITABLE_STATUSES: readonly LoadStatus[] = ["draft", "open", "awaiting_payment", "expired"];

export const CANCEL_FROM: readonly LoadStatus[] = ["draft", "open", "awaiting_payment"];

const LIVE_PAYMENT_STATUSES = ["processing", "succeeded", "partially_refunded", "disputed"];

export type LoadMoneyState = { paymentStatuses: string[]; hasPayout: boolean };

export function adminLoadActions(status: LoadStatus, money: LoadMoneyState): AdminLoadAction[] {
  const actions: AdminLoadAction[] = [];
  if (CANCEL_FROM.includes(status) && canTransition(status, "cancelled", "admin")) actions.push("cancel");
  if (canTransition(status, "open", "admin") && reopenBlocker(status, money) === null) actions.push("reopen");
  if (status === "delivered" && canTransition(status, "completed", "admin")) actions.push("complete");
  return actions;
}

export function reopenBlocker(status: LoadStatus, money: LoadMoneyState): string | null {
  if (!canTransition(status, "open", "admin")) return "This load can't be reopened from its current status.";
  if (status !== "cancelled") return null;
  if (money.hasPayout) return "A carrier payout exists for this load, so it can't be relisted.";
  if (money.paymentStatuses.some((s) => LIVE_PAYMENT_STATUSES.includes(s))) return "Money is still held for this load. Refund or settle it before relisting.";
  return null;
}

export function deleteBlocker(paymentCount: number): string | null {
  return paymentCount > 0 ? "This load has payment records. Payments and the ledger must stay intact, so cancel the load instead." : null;
}

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

export type StopDates = { windowStart: string; windowEnd?: string };

export function loadDateIssues(pickup: StopDates, dropoff: StopDates): { field: "pickupStart" | "pickupEnd" | "dropoffStart" | "dropoffEnd"; message: string }[] {
  const issues: { field: "pickupStart" | "pickupEnd" | "dropoffStart" | "dropoffEnd"; message: string }[] = [];
  if (!isoDate.test(pickup.windowStart)) issues.push({ field: "pickupStart", message: "Choose a pickup date" });
  if (!isoDate.test(dropoff.windowStart)) issues.push({ field: "dropoffStart", message: "Choose a delivery date" });
  if (pickup.windowEnd && !isoDate.test(pickup.windowEnd)) issues.push({ field: "pickupEnd", message: "Use a valid date" });
  if (dropoff.windowEnd && !isoDate.test(dropoff.windowEnd)) issues.push({ field: "dropoffEnd", message: "Use a valid date" });
  if (issues.length) return issues;
  if (pickup.windowEnd && pickup.windowEnd < pickup.windowStart) issues.push({ field: "pickupEnd", message: "Must be on or after the first pickup date" });
  if (dropoff.windowEnd && dropoff.windowEnd < dropoff.windowStart) issues.push({ field: "dropoffEnd", message: "Must be on or after the first delivery date" });
  if (dropoff.windowStart < pickup.windowStart) issues.push({ field: "dropoffStart", message: "Delivery can't be before pickup" });
  return issues;
}

export function parseUsdToCents(raw: string): number | null {
  const clean = raw.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

export type PaymentStatus = "requires_payment" | "processing" | "succeeded" | "refunded" | "partially_refunded" | "disputed" | "failed" | "canceled";

export const MANUAL_PAYMENT_FROM: readonly PaymentStatus[] = ["requires_payment", "processing"];

export function manualPaymentBlocker(p: { status: PaymentStatus; bidId: string }, l: { status: LoadStatus; acceptedBidId: string | null }, bidStatus: string): string | null {
  if (!MANUAL_PAYMENT_FROM.includes(p.status)) return "Only unpaid or processing checkouts can be marked as paid.";
  if (l.status !== "awaiting_payment") return "The load is no longer waiting for payment.";
  if (l.acceptedBidId !== p.bidId) return "The shipper picked a different bid since this checkout was started.";
  if (bidStatus !== "active" && bidStatus !== "accepted") return "The bid for this payment is no longer active.";
  return null;
}

export const REFUNDABLE_FROM: readonly PaymentStatus[] = ["succeeded", "partially_refunded"];

export function refundableCents(p: { amountCents: number; refundedCents: number }) {
  return Math.max(0, p.amountCents - p.refundedCents);
}

export function applyRefund(p: { amountCents: number; refundedCents: number; status: PaymentStatus }, cents: number): { refundedCents: number; status: "refunded" | "partially_refunded" } {
  if (!REFUNDABLE_FROM.includes(p.status)) throw new Error("Only captured payments can be refunded.");
  if (!Number.isInteger(cents) || cents <= 0) throw new Error("Enter an amount above $0.");
  const left = refundableCents(p);
  if (cents > left) throw new Error(`At most ${formatUsd(left)} is left to refund.`);
  const refunded = p.refundedCents + cents;
  return { refundedCents: refunded, status: refunded >= p.amountCents ? "refunded" : "partially_refunded" };
}
