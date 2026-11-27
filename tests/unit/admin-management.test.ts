import { describe, expect, it } from "vitest";
import { adminLoadActions, applyRefund, deleteBlocker, loadDateIssues, manualPaymentBlocker, parseUsdToCents, refundableCents, reopenBlocker } from "@/features/admin/load-admin";
import { canTransition } from "@/server/loads/transitions";

const noMoney = { paymentStatuses: [], hasPayout: false };

describe("admin load actions", () => {
  it("offers cancel before booking", () => {
    expect(adminLoadActions("draft", noMoney)).toContain("cancel");
    expect(adminLoadActions("open", noMoney)).toContain("cancel");
    expect(adminLoadActions("awaiting_payment", noMoney)).toContain("cancel");
    expect(adminLoadActions("booked", noMoney)).not.toContain("cancel");
  });
  it("offers reopen for drafts, expired and cancelled loads", () => {
    expect(adminLoadActions("draft", noMoney)).toContain("reopen");
    expect(adminLoadActions("expired", noMoney)).toContain("reopen");
    expect(adminLoadActions("cancelled", noMoney)).toContain("reopen");
    expect(adminLoadActions("completed", noMoney)).toEqual([]);
  });
  it("offers complete only on delivered loads", () => {
    expect(adminLoadActions("delivered", noMoney)).toEqual(["complete"]);
    expect(adminLoadActions("in_transit", noMoney)).toEqual([]);
  });
  it("blocks relisting a cancelled load with money held or a payout", () => {
    expect(reopenBlocker("cancelled", { paymentStatuses: ["succeeded"], hasPayout: false })).toMatch(/held/);
    expect(reopenBlocker("cancelled", { paymentStatuses: ["refunded"], hasPayout: true })).toMatch(/payout/);
    expect(reopenBlocker("cancelled", { paymentStatuses: ["refunded", "canceled"], hasPayout: false })).toBeNull();
    expect(adminLoadActions("cancelled", { paymentStatuses: ["partially_refunded"], hasPayout: false })).not.toContain("reopen");
  });
  it("keeps admin transitions out of shipper and carrier paths", () => {
    expect(canTransition("cancelled", "open", "shipper")).toBe(false);
    expect(canTransition("delivered", "completed", "carrier")).toBe(false);
    expect(canTransition("completed", "open", "admin")).toBe(false);
  });
});

describe("load deletion", () => {
  it("is blocked when payments exist", () => {
    expect(deleteBlocker(0)).toBeNull();
    expect(deleteBlocker(2)).toMatch(/payment/);
  });
});

describe("load date edits", () => {
  it("accepts a valid window", () => expect(loadDateIssues({ windowStart: "2026-12-01", windowEnd: "2026-12-03" }, { windowStart: "2026-12-04" })).toEqual([]));
  it("rejects delivery before pickup", () => expect(loadDateIssues({ windowStart: "2026-12-05" }, { windowStart: "2026-12-04" })[0]?.field).toBe("dropoffStart"));
  it("rejects a window end before its start", () => expect(loadDateIssues({ windowStart: "2026-12-05", windowEnd: "2026-12-01" }, { windowStart: "2026-12-06" })[0]?.field).toBe("pickupEnd"));
  it("rejects malformed dates", () => expect(loadDateIssues({ windowStart: "12/05/2026" }, { windowStart: "" }).map((i) => i.field)).toEqual(["pickupStart", "dropoffStart"]));
});

describe("money helpers", () => {
  it("parses dollar input", () => {
    expect(parseUsdToCents("$1,250.5")).toBe(125050);
    expect(parseUsdToCents("12")).toBe(1200);
    expect(parseUsdToCents("1.234")).toBeNull();
    expect(parseUsdToCents("abc")).toBeNull();
  });
  it("computes what is left to refund", () => expect(refundableCents({ amountCents: 10_000, refundedCents: 2_500 })).toBe(7_500));
  it("marks partial and full refunds", () => {
    expect(applyRefund({ amountCents: 10_000, refundedCents: 0, status: "succeeded" }, 4_000)).toEqual({ refundedCents: 4_000, status: "partially_refunded" });
    expect(applyRefund({ amountCents: 10_000, refundedCents: 4_000, status: "partially_refunded" }, 6_000)).toEqual({ refundedCents: 10_000, status: "refunded" });
  });
  it("rejects refunds that are too large, empty or on uncaptured payments", () => {
    expect(() => applyRefund({ amountCents: 10_000, refundedCents: 4_000, status: "partially_refunded" }, 6_001)).toThrow(/\$60\.00/);
    expect(() => applyRefund({ amountCents: 10_000, refundedCents: 0, status: "succeeded" }, 0)).toThrow();
    expect(() => applyRefund({ amountCents: 10_000, refundedCents: 0, status: "requires_payment" }, 100)).toThrow(/captured/);
  });
});

describe("manual payments", () => {
  const p = { status: "requires_payment" as const, bidId: "b1" };
  it("allows a pending checkout on the accepted bid", () => expect(manualPaymentBlocker(p, { status: "awaiting_payment", acceptedBidId: "b1" }, "active")).toBeNull());
  it("blocks an expired checkout once the load is back open", () => expect(manualPaymentBlocker({ status: "canceled", bidId: "b1" }, { status: "open", acceptedBidId: null }, "active")).toMatch(/unpaid/));
  it("blocks paid, superseded or closed cases", () => {
    expect(manualPaymentBlocker({ status: "succeeded", bidId: "b1" }, { status: "awaiting_payment", acceptedBidId: "b1" }, "active")).toMatch(/unpaid/);
    expect(manualPaymentBlocker(p, { status: "awaiting_payment", acceptedBidId: "b2" }, "active")).toMatch(/different bid/);
    expect(manualPaymentBlocker(p, { status: "cancelled", acceptedBidId: null }, "active")).toMatch(/no longer waiting/);
    expect(manualPaymentBlocker(p, { status: "open", acceptedBidId: null }, "active")).toMatch(/no longer waiting/);
    expect(manualPaymentBlocker(p, { status: "awaiting_payment", acceptedBidId: "b1" }, "withdrawn")).toMatch(/bid/);
  });
});
