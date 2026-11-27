import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/env", () => ({ env: { NODE_ENV: "test", PLATFORM_FEE_BPS: 1000 } }));

const profileRows = vi.hoisted(() => ({ rows: [] as Array<{ states: string[] }> }));
vi.mock("@/server/db/client", () => {
  const chain = { from: () => chain, where: () => chain, limit: async () => profileRows.rows };
  return { db: { select: () => chain } };
});
vi.mock("@/server/actions/safe-action", () => ({ ActionError: class ActionError extends Error {} }));

const loads = vi.hoisted(() => ({ listShipperLoads: vi.fn(), getShipperLoad: vi.fn(), getLoadForCarrier: vi.fn() }));
const bids = vi.hoisted(() => ({ listCarrierBids: vi.fn(), placeBid: vi.fn() }));
const board = vi.hoisted(() => ({ listBoardLoads: vi.fn() }));
const funnel = vi.hoisted(() => ({ publishForShipper: vi.fn() }));
const geo = vi.hoisted(() => ({ resolveRoute: vi.fn() }));
const matcher = vi.hoisted(() => ({ findMatches: vi.fn(), priceCandidates: vi.fn(), buildMoveLoad: vi.fn() }));
const access = vi.hoisted(() => ({ loadWithRole: vi.fn() }));
const trips = vi.hoisted(() => ({ listTrips: vi.fn(), trackingFor: vi.fn(), listOrgDrivers: vi.fn(), assignDriver: vi.fn(), startTrip: vi.fn() }));

vi.mock("@/server/loads/service", () => loads);
vi.mock("@/server/bids/service", () => bids);
vi.mock("@/features/board/queries", () => board);
vi.mock("@/server/matcher/funnel", () => funnel);
vi.mock("@/server/matcher/geo", () => geo);
vi.mock("@/server/matcher/service", () => matcher);
vi.mock("@/server/trips/access", () => access);
vi.mock("@/server/trips/service", () => trips);
vi.mock("@/server/visibility", () => ({ userHidden: async () => false }));

const { runScript, rankBids, pickBid, isFresh, searchFaq, PENDING_TTL_MS } = await import("@/server/ai/scripts");
const { ActionError } = await import("@/server/actions/safe-action");

import type { Actor } from "@/server/actor";
import type { ScriptContext, ScriptReply } from "@/server/ai/scripts";
import type { AssistantAction, PendingAction } from "@/server/ai/types";
import type { ViewerRole } from "@/server/viewer/viewer";

const now = new Date(2026, 10, 27, 10, 0, 0);

function ctxFor(role: ViewerRole, overrides: Partial<Actor> = {}, page: ScriptContext["page"] = null): ScriptContext {
  const actor: Actor = {
    userId: "u1",
    name: "Sam Tester",
    email: "sam@example.com",
    accountType: role === "shipper" ? "shipper" : "carrier",
    isAdmin: false,
    orgId: role === "shipper" ? null : "org1",
    orgRole: role === "shipper" ? null : role,
    carrierVerified: true,
    payoutsEnabled: true,
    ...overrides,
  };
  return { actor, role, page, now };
}

const replies = (r: ScriptReply | null) => (r?.actions ?? []).flatMap((a) => (a.type === "reply" ? [a.text] : []));
const links = (r: ScriptReply | null) => (r?.actions ?? []).flatMap((a: AssistantAction) => (a.type === "navigate" ? [a.href] : a.type === "card" && a.card.href ? [a.card.href] : []));

async function turn(ctx: ScriptContext, text: string, pending: PendingAction | null = null) {
  return runScript(ctx, text, pending);
}

const route = {
  origin: { label: "New York, NY 10001", city: "New York", state: "NY", postalCode: "10001", lat: 40.7, lng: -74, precision: "zip" as const },
  destination: { label: "Miami, FL 33101", city: "Miami", state: "FL", postalCode: "33101", lat: 25.7, lng: -80.2, precision: "zip" as const },
  miles: 1280,
  method: "estimated" as const,
};

const match = (id: string, name: string, cents: number) => ({
  carrierOrgId: id,
  name,
  logo: null,
  verified: true,
  yearsInBusiness: 5,
  rating: 4.8,
  reviewCount: 20,
  completedLoads: 30,
  lines: [],
  ratePerCuFtCents: 100,
  carrierCents: cents,
  platformFeeCents: cents / 10,
  shipperTotalCents: cents * 1.1,
  labels: ["best_value"],
});

const stop = (city: string, state: string, date?: string) => ({ address: "", city, state, postalCode: "", windowStart: date });

const bid = (id: string, carrierName: string, amountCents: number, extra: Record<string, unknown> = {}) => ({
  id,
  carrierName,
  amountCents,
  status: "active",
  fmcsaStatus: "verified",
  rating: 4.5,
  reviews: 10,
  completedLoads: 12,
  estimatedPickupAt: new Date("2026-12-12T12:00:00Z"),
  estimatedDeliveryAt: new Date("2026-12-15T12:00:00Z"),
  ...extra,
});

const shipperLoad = (status = "open", bidsList = [bid("b1", "Swift Movers", 120000), bid("b2", "Budget Haul", 90000, { fmcsaStatus: "pending", rating: null, reviews: 0, completedLoads: 0 })]) => ({
  load: { id: "l1", publicId: "AS-7K2P9Q", title: "Moving NY to FL", status, category: "long_distance_moving", pickup: { ...stop("New York", "NY", "2026-12-12"), postalCode: "10001" }, dropoff: { ...stop("Miami", "FL"), postalCode: "33101" }, details: { moveRequest: { bedrooms: 2, moveType: "apartment" } } },
  bids: bidsList,
  carrier: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  profileRows.rows = [];
});

describe("helpers", () => {
  it("ranks bids by value, not only price", () => {
    const ranked = rankBids([bid("cheap", "Unverified Co", 90000, { fmcsaStatus: "pending", rating: null, reviews: 0, completedLoads: 0 }), bid("solid", "Solid Co", 95000), bid("gone", "Gone Co", 50000, { status: "withdrawn" })]);
    expect(ranked.map((b) => b.id)).toEqual(["solid", "cheap"]);
  });

  it("picks bids by name, cheapest and rank", () => {
    const ranked = rankBids([bid("a", "Alpha Moving", 100000), bid("b", "Beta Haul", 80000)]);
    expect(pickBid(ranked, { carrier: "beta" })?.id).toBe("b");
    expect(pickBid(ranked, { cheapest: true })?.id).toBe("b");
    expect(pickBid(ranked, { rank: 1 })?.id).toBe(ranked[0]!.id);
    expect(pickBid(ranked, {})).toBeNull();
  });

  it("expires pending actions", () => {
    const p: PendingAction = { kind: "trip_start", stage: "confirm", slots: { publicId: "AS-7K2P9Q" }, at: now.toISOString() };
    expect(isFresh(p, now)).toBe(true);
    expect(isFresh(p, new Date(now.getTime() + PENDING_TTL_MS + 1))).toBe(false);
  });

  it("answers fee questions from the help content", () => {
    expect(searchFaq("what does it cost a carrier")[0]?.question).toMatch(/cost/i);
  });
});

describe("everyone", () => {
  it("returns null for open questions so OpenAI can answer", async () => {
    expect(await turn(ctxFor("shipper"), "write me a haiku about pallets")).toBeNull();
  });

  it.each(["shipper", "owner", "driver"] as const)("shows help for %s", async (role) => {
    const r = await turn(ctxFor(role), "help");
    expect(r?.intent).toBe("help");
    expect(r?.text).toContain("Here's what I can do");
  });

  it("answers small talk with canned replies instead of OpenAI", async () => {
    const thanks = await turn(ctxFor("owner"), "thanks!");
    expect(thanks?.intent).toBe("canned.thanks");
    const human = await turn(ctxFor("shipper"), "can I talk to a real person?");
    expect(human?.intent).toBe("canned.human");
    expect(human?.text).toContain("support@allship.ai");
  });

  it("keeps a pending confirmation through small talk", async () => {
    const pending: PendingAction = { kind: "trip_start", stage: "confirm", slots: { publicId: "AS-7K2P9Q" }, at: now.toISOString() };
    const r = await turn(ctxFor("driver"), "how are you?", pending);
    expect(r?.intent).toBe("canned.how_are_you");
    expect(r?.pending).toEqual(pending);
  });

  it("says nothing is pending when confirming out of context", async () => {
    const r = await turn(ctxFor("shipper"), "yes");
    expect(r?.intent).toBe("confirm.none");
    expect(funnel.publishForShipper).not.toHaveBeenCalled();
  });
});

describe("shipper: create a move", () => {
  beforeEach(() => {
    matcher.findMatches.mockResolvedValue({ ok: true, resolved: route, route: { from: "New York, NY", to: "Miami, FL", miles: 1280, method: "estimated", category: "long_distance_moving" }, volumeCuFt: 600, matches: [match("m1", "Swift Movers", 300000), match("m2", "Budget Haul", 250000)], requirements: [] });
    geo.resolveRoute.mockResolvedValue(route);
    matcher.buildMoveLoad.mockReturnValue({ estimatedVolumeCuFt: 600, pickup: {}, dropoff: {} });
    funnel.publishForShipper.mockResolvedValue("/app/loads/AS-NEW123?welcome=1");
  });

  it("previews and waits for confirmation without writing", async () => {
    const r = await turn(ctxFor("shipper"), "move 2 bedrooms from 10001 to 33101 on Dec 12");
    expect(r?.intent).toBe("create_move");
    expect(matcher.findMatches).toHaveBeenCalledWith(expect.objectContaining({ from: "10001", to: "33101", bedrooms: 2, pickupDate: "2026-12-12", moveType: "apartment" }), false);
    expect(funnel.publishForShipper).not.toHaveBeenCalled();
    expect(r?.pending).toMatchObject({ kind: "create_move", stage: "confirm" });
    expect(replies(r)).toEqual(["post for bids", "edit", "cancel"]);
    const movers = r!.actions.flatMap((a) => (a.type === "mover" ? [a.mover] : []));
    expect(movers.map((m) => [m.rank, m.name, m.totalCents, m.reserveCents, m.bookText])).toEqual([
      [1, "Swift Movers", 330000, 30000, "book 1"],
      [2, "Budget Haul", 275000, 25000, "book 2"],
    ]);
    expect(r?.actions.some((a) => a.type === "prefill_bid" || a.type === "card")).toBe(false);
    expect(r?.plan).toMatchObject({ items: [{ status: "pending" }, { status: "pending" }, { status: "pending" }] });
    expect(r?.steps).toEqual(expect.arrayContaining(["Resolving 10001 → New York, NY", "Pricing 600 ft³ over 1,280 mi", "Checking 2 movers' rate cards", "Ranking by total price"]));
  });

  it("posts the move after yes", async () => {
    const first = await turn(ctxFor("shipper"), "move 2 bedrooms from 10001 to 33101 on Dec 12");
    const r = await turn(ctxFor("shipper"), "yes", first!.pending);
    expect(funnel.publishForShipper).toHaveBeenCalledWith({ id: "u1", email: "sam@example.com" }, expect.anything());
    expect(matcher.buildMoveLoad).toHaveBeenCalledWith(expect.anything(), route, null);
    expect(r?.text).toContain("AS-NEW123");
    expect(links(r)).toContain("/app/loads/AS-NEW123?welcome=1");
    expect(r?.pending).toBeNull();
  });

  it("books an instant quote only when the price still matches", async () => {
    const first = await turn(ctxFor("shipper"), "move 2 bedrooms from 10001 to 33101 on Dec 12");
    matcher.priceCandidates.mockResolvedValue([{ ...match("m2", "Budget Haul", 260000) }]);
    const preview = await turn(ctxFor("shipper"), "book 2", first!.pending);
    expect(preview?.intent).toBe("create_move.book_preview");
    expect(preview?.pending).toMatchObject({ stage: "confirm", choice: 1 });
    expect(preview?.plan?.items.map((i) => i.status)).toEqual(["pending", "pending", "pending", "pending"]);
    expect(matcher.priceCandidates).not.toHaveBeenCalled();
    expect(funnel.publishForShipper).not.toHaveBeenCalled();
    const changed = await turn(ctxFor("shipper"), "yes", preview!.pending);
    expect(changed?.text).toContain("price changed");
    expect(changed?.plan?.items[0]?.status).toBe("error");
    expect(funnel.publishForShipper).not.toHaveBeenCalled();
    funnel.publishForShipper.mockResolvedValue("/app/loads/AS-NEW123?welcome=1&bid=bid9#bids");
    const booked = await turn(ctxFor("shipper"), "yes", changed!.pending);
    expect(matcher.buildMoveLoad).toHaveBeenLastCalledWith(expect.anything(), route, expect.objectContaining({ carrierOrgId: "m2", carrierCents: 260000 }));
    expect(booked?.text).toContain("Nothing is charged");
    expect(booked?.plan?.items.every((i) => i.status === "done")).toBe(true);
    expect(links(booked)).toContain("/app/loads/AS-NEW123?welcome=1&bid=bid9#bids");
  });

  it("posts for bids from the preview button even after choosing a mover", async () => {
    const first = await turn(ctxFor("shipper"), "move 2 bedrooms from 10001 to 33101 on Dec 12");
    const preview = await turn(ctxFor("shipper"), "book 1", first!.pending);
    const posted = await turn(ctxFor("shipper"), "post for bids", preview!.pending);
    expect(matcher.buildMoveLoad).toHaveBeenLastCalledWith(expect.anything(), route, null);
    expect(posted?.intent).toBe("create_move.post");
    expect(posted?.plan?.items.map((i) => i.status)).toEqual(["done", "done", "done"]);
  });

  it("asks for missing slots one at a time and accepts short answers", async () => {
    const a = await turn(ctxFor("shipper"), "I want to move");
    expect(a?.pending).toMatchObject({ stage: "collect", ask: "from" });
    const b = await turn(ctxFor("shipper"), "Austin, TX", a!.pending);
    expect(b?.pending).toMatchObject({ ask: "to", slots: { from: "Austin, TX" } });
    const c = await turn(ctxFor("shipper"), "33101", b!.pending);
    expect(c?.pending).toMatchObject({ ask: "bedrooms", slots: { to: "33101" } });
    const d = await turn(ctxFor("shipper"), "3", c!.pending);
    expect(d?.pending).toMatchObject({ ask: "date", slots: { bedrooms: 3 } });
    const e = await turn(ctxFor("shipper"), "next friday", d!.pending);
    expect(e?.pending).toMatchObject({ stage: "confirm", slots: { date: "2026-12-04" } });
    expect(matcher.findMatches).toHaveBeenCalledTimes(1);
  });

  it("lets the user edit before confirming", async () => {
    const first = await turn(ctxFor("shipper"), "move 2 bedrooms from 10001 to 33101 on Dec 12");
    const edit = await turn(ctxFor("shipper"), "edit", first!.pending);
    expect(edit?.pending?.stage).toBe("collect");
    const changed = await turn(ctxFor("shipper"), "3 bedrooms", edit!.pending);
    expect(changed?.pending).toMatchObject({ stage: "confirm", slots: { bedrooms: 3, from: "10001" } });
  });

  it("cancels without writing", async () => {
    const first = await turn(ctxFor("shipper"), "move 2 bedrooms from 10001 to 33101 on Dec 12");
    const r = await turn(ctxFor("shipper"), "cancel", first!.pending);
    expect(r?.intent).toBe("cancel");
    expect(r?.pending).toBeNull();
    expect(funnel.publishForShipper).not.toHaveBeenCalled();
  });

  it("ignores an expired confirmation", async () => {
    const first = await turn(ctxFor("shipper"), "move 2 bedrooms from 10001 to 33101 on Dec 12");
    const later = { ...ctxFor("shipper"), now: new Date(now.getTime() + PENDING_TTL_MS + 1000) };
    const r = await turn(later, "yes", first!.pending);
    expect(r?.intent).toBe("confirm.none");
    expect(funnel.publishForShipper).not.toHaveBeenCalled();
  });

  it("asks again when a place can't be found", async () => {
    matcher.findMatches.mockResolvedValueOnce({ ok: false, field: "to", message: "We couldn't find that place." });
    const r = await turn(ctxFor("shipper"), "move 2 bedrooms from 10001 to Nowhereville on Dec 12");
    expect(r?.pending).toMatchObject({ stage: "collect", ask: "to" });
    expect(r?.text).toContain("couldn't find");
  });

  it("refuses carrier accounts", async () => {
    const r = await turn(ctxFor("shipper", { accountType: "carrier", orgId: "org1" }), "move 2 bedrooms from 10001 to 33101 on Dec 12");
    expect(r?.text).toMatch(/Only customer accounts/);
    expect(matcher.findMatches).not.toHaveBeenCalled();
  });

  it("refuses a past date", async () => {
    const r = await turn(ctxFor("shipper"), "move 2 bedrooms from 10001 to 33101 on 2026-11-01");
    expect(r?.pending).toMatchObject({ ask: "date" });
    expect(matcher.findMatches).not.toHaveBeenCalled();
  });
});

describe("tour and estimates", () => {
  it.each(["shipper", "owner", "driver"] as const)("offers the welcome tour for %s", async (role) => {
    const r = await turn(ctxFor(role), "Show me around");
    expect(r?.actions.find((a) => a.type === "start_tour")).toMatchObject({ tourId: role === "shipper" ? "welcome-shipper" : role === "driver" ? "welcome-driver" : "welcome-carrier" });
  });

  it("estimates a move from bedrooms and miles", async () => {
    const r = await turn(ctxFor("shipper"), "Roughly what does it cost to move a 2-bedroom apartment 900 miles?");
    expect(r?.text).toMatch(/\$[\d,]+ to \$[\d,]+/);
    expect(replies(r)).toContain("I want to move");
  });

  it("asks for what's missing in an estimate", async () => {
    const r = await turn(ctxFor("shipper"), "how much does a move cost?");
    expect(r?.text).toContain("bedrooms and the route");
  });
});

describe("shipper: other loads, bids and status", () => {
  it("drafts a car load into the form instead of writing", async () => {
    const r = await turn(ctxFor("shipper"), "ship a car from Dallas, TX to 80202 on Dec 3");
    const prefill = r?.actions.find((a) => a.type === "prefill_load");
    expect(prefill).toMatchObject({ prefill: { category: "car_or_light_truck", pickup: { city: "Dallas", state: "TX", date: "2026-12-03" }, dropoff: { postalCode: "80202" } } });
  });

  it("shows ranked bids with accept buttons", async () => {
    loads.getShipperLoad.mockResolvedValue(shipperLoad());
    const r = await turn(ctxFor("shipper"), "show bids on AS-7K2P9Q");
    expect(r?.text).toContain("2 active bids");
    expect(replies(r)).toContain("accept bid 1 on AS-7K2P9Q");
    const cards = r!.actions.flatMap((a) => (a.type === "card" ? [a.card.title] : []));
    expect(cards[0]).toBe("Swift Movers");
  });

  it("uses the only load with bids when no id is given", async () => {
    loads.listShipperLoads.mockResolvedValue([{ publicId: "AS-7K2P9Q", bids: 2, pickup: stop("New York", "NY"), dropoff: stop("Miami", "FL") }, { publicId: "AS-OTHER2", bids: 0, pickup: stop("A", "TX"), dropoff: stop("B", "TX") }]);
    loads.getShipperLoad.mockResolvedValue(shipperLoad());
    const r = await turn(ctxFor("shipper"), "any bids?");
    expect(loads.getShipperLoad).toHaveBeenCalledWith(expect.anything(), "AS-7K2P9Q");
    expect(r?.intent).toBe("show_bids");
  });

  it("reports when a load isn't on the account", async () => {
    loads.getShipperLoad.mockResolvedValue(null);
    const r = await turn(ctxFor("shipper"), "status of AS-ZZZZ99");
    expect(r?.text).toContain("can't find AS-ZZZZ99");
  });

  it("gives load status with a link", async () => {
    loads.getShipperLoad.mockResolvedValue(shipperLoad("booked"));
    const r = await turn(ctxFor("shipper"), "where is my load AS-7K2P9Q");
    expect(r?.text).toContain("booked");
    expect(links(r)).toContain("/app/loads/AS-7K2P9Q");
  });

  it("finds carriers for a moving load from the matcher and bids", async () => {
    loads.getShipperLoad.mockResolvedValue(shipperLoad());
    matcher.findMatches.mockResolvedValue({ ok: true, route: {}, volumeCuFt: 600, matches: [match("m1", "Instant Movers", 200000)], requirements: [] });
    const r = await turn(ctxFor("shipper"), "find movers for AS-7K2P9Q");
    const titles = r!.actions.flatMap((a) => (a.type === "card" ? [a.card.title] : []));
    expect(titles).toEqual(["Instant Movers", "Swift Movers", "Budget Haul"]);
  });

  it("accepting a bid hands off to the payment page without charging", async () => {
    loads.getShipperLoad.mockResolvedValue(shipperLoad());
    const r = await turn(ctxFor("shipper"), "accept the cheapest bid on AS-7K2P9Q");
    expect(r?.pending).toMatchObject({ kind: "accept_bid", slots: { bidId: "b2" } });
    expect(r?.text).toContain("Nothing is charged");
    const done = await turn(ctxFor("shipper"), "yes", r!.pending);
    expect(links(done)).toEqual(["/app/loads/AS-7K2P9Q?bid=b2#bids"]);
    expect(bids.placeBid).not.toHaveBeenCalled();
  });

  it("asks which bid when the pick is ambiguous", async () => {
    loads.getShipperLoad.mockResolvedValue(shipperLoad());
    const r = await turn(ctxFor("shipper"), "accept a bid on AS-7K2P9Q");
    expect(r?.pending).toBeNull();
    expect(replies(r)).toEqual(["accept bid 1 on AS-7K2P9Q", "accept bid 2 on AS-7K2P9Q"]);
  });

  it("won't accept on a booked load", async () => {
    loads.getShipperLoad.mockResolvedValue(shipperLoad("booked"));
    const r = await turn(ctxFor("shipper"), "accept bid 1 on AS-7K2P9Q");
    expect(r?.text).toContain("isn't taking bids");
    expect(r?.pending).toBeNull();
  });
});

describe("carrier: loads and bids", () => {
  const boardRow = (publicId: string, pickupState: string, dropoffState: string) => ({ id: publicId, publicId, title: "2BR move", category: "long_distance_moving", pickupCity: "Dallas", pickupState, pickupStart: "2026-12-10", dropoffCity: "Denver", dropoffState, targetPriceCents: 150000, bids: 1, myBidCents: null });

  it("finds loads by state", async () => {
    board.listBoardLoads.mockResolvedValue([boardRow("AS-AAAA22", "TX", "CA")]);
    const r = await turn(ctxFor("owner"), "find loads from TX to CA");
    expect(board.listBoardLoads).toHaveBeenCalledWith({ categories: [], from: "TX", to: "CA", sort: "newest" }, "org1");
    expect(links(r)).toContain("/app/board/AS-AAAA22");
    expect(replies(r)).toContain("bid on AS-AAAA22");
  });

  it("filters to the company's lanes", async () => {
    profileRows.rows = [{ states: ["TX"] }];
    board.listBoardLoads.mockResolvedValue([boardRow("AS-AAAA22", "TX", "CA"), boardRow("AS-BBBB33", "NY", "NJ")]);
    const r = await turn(ctxFor("dispatcher"), "open loads on my lanes");
    expect(links(r)).toEqual(["/app/board/AS-AAAA22"]);
  });

  it("refuses carrier commands for a driver", async () => {
    const r = await runScript(ctxFor("driver"), "find loads from TX to CA", null);
    expect(board.listBoardLoads).not.toHaveBeenCalled();
    expect(r?.intent ?? null).not.toBe("find_loads");
  });

  const carrierLoad = (status = "open") => ({ load: { id: "l9", publicId: "AS-7K2P9Q", title: "2BR move", status, pickup: stop("Dallas", "TX", "2026-12-10"), dropoff: stop("Denver", "CO", "2026-12-13"), targetPriceCents: 150000 }, bidCount: 2, myBid: null });

  it("previews a bid then places it on yes", async () => {
    loads.getLoadForCarrier.mockResolvedValue(carrierLoad());
    bids.placeBid.mockResolvedValue({ id: "bid1", updated: false });
    const r = await turn(ctxFor("owner"), "bid $1,200 on AS-7K2P9Q");
    expect(r?.pending).toMatchObject({ kind: "place_bid", stage: "confirm", slots: { amount: 1200, pickupDate: "2026-12-10", deliveryDate: "2026-12-13" } });
    expect(bids.placeBid).not.toHaveBeenCalled();
    const done = await turn(ctxFor("owner"), "yes", r!.pending);
    expect(bids.placeBid).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1" }), expect.objectContaining({ loadId: "l9", amount: 1200, estimatedPickupAt: "2026-12-10", estimatedDeliveryAt: "2026-12-13", aiAssisted: true }));
    const message = bids.placeBid.mock.calls[0]![1].message as string;
    expect(message.length).toBeGreaterThanOrEqual(80);
    expect(done?.text).toContain("Placed your bid of $1,200.00");
  });

  it("asks for the amount and takes a bare number", async () => {
    loads.getLoadForCarrier.mockResolvedValue(carrierLoad());
    const r = await turn(ctxFor("owner"), "bid on AS-7K2P9Q");
    expect(r?.pending).toMatchObject({ stage: "collect", ask: "amount" });
    expect(replies(r)).toContain("$1500");
    const next = await turn(ctxFor("owner"), "1350", r!.pending);
    expect(next?.pending).toMatchObject({ stage: "confirm", slots: { amount: 1350 } });
  });

  it("uses the load on screen", async () => {
    loads.getLoadForCarrier.mockResolvedValue(carrierLoad());
    const r = await turn(ctxFor("owner", {}, { path: "/app/board/AS-7K2P9Q", publicId: "AS-7K2P9Q" }), "bid 1200");
    expect(r?.pending).toMatchObject({ slots: { publicId: "AS-7K2P9Q", amount: 1200 } });
  });

  it("refuses unverified carriers before writing", async () => {
    const r = await turn(ctxFor("owner", { carrierVerified: false }), "bid $1,200 on AS-7K2P9Q");
    expect(r?.text).toContain("verified USDOT");
    expect(loads.getLoadForCarrier).not.toHaveBeenCalled();
  });

  it("reports closed loads", async () => {
    loads.getLoadForCarrier.mockResolvedValue(null);
    const r = await turn(ctxFor("owner"), "bid $1,200 on AS-7K2P9Q");
    expect(r?.text).toContain("isn't open");
    expect(r?.pending).toBeNull();
  });

  it("surfaces service errors on submit", async () => {
    loads.getLoadForCarrier.mockResolvedValue(carrierLoad());
    bids.placeBid.mockRejectedValue(new ActionError("Bidding on this load has closed."));
    const r = await turn(ctxFor("owner"), "bid $1,200 on AS-7K2P9Q");
    const done = await turn(ctxFor("owner"), "yes", r!.pending);
    expect(done?.text).toBe("Bidding on this load has closed.");
  });

  it("lists bids", async () => {
    bids.listCarrierBids.mockResolvedValue([{ loadPublicId: "AS-7K2P9Q", amountCents: 120000, loadStatus: "open", pickup: stop("Dallas", "TX"), dropoff: stop("Denver", "CO") }]);
    const r = await turn(ctxFor("owner"), "show my bids");
    expect(bids.listCarrierBids).toHaveBeenCalledWith(expect.anything(), "active");
    expect(r?.text).toContain("AS-7K2P9Q");
  });
});

describe("carrier: drivers", () => {
  const members = [
    { userId: "d1", role: "driver", name: "Maria Lopez" },
    { userId: "d2", role: "driver", name: "John Smith" },
    { userId: "o1", role: "owner", name: "Sam Tester" },
  ];
  const trip = (publicId: string, status: string, driverId: string | null) => ({ id: publicId, publicId, title: "Trip", status, driverId, pickup: stop("Dallas", "TX", "2026-12-10"), dropoff: stop("Denver", "CO") });

  beforeEach(() => {
    trips.listOrgDrivers.mockResolvedValue(members);
    trips.listTrips.mockImplementation(async (_a: unknown, filter: string) => (filter === "upcoming" ? [trip("AS-7K2P9Q", "booked", null)] : [trip("AS-BUSY22", "in_transit", "d2")]));
    access.loadWithRole.mockResolvedValue({ load: { id: "l9", publicId: "AS-7K2P9Q", status: "booked", driverId: null, pickup: stop("Dallas", "TX", "2026-12-10"), dropoff: stop("Denver", "CO") }, role: "carrier" });
  });

  it("finds available drivers and suggests an assignment", async () => {
    const r = await turn(ctxFor("dispatcher"), "available drivers");
    expect(r?.text).toContain("1 of 2 drivers");
    expect(replies(r)).toContain("assign Maria Lopez to AS-7K2P9Q");
  });

  it("assigns a driver after confirmation", async () => {
    const r = await turn(ctxFor("owner"), "assign Maria to AS-7K2P9Q");
    expect(r?.pending).toMatchObject({ kind: "assign_driver", stage: "confirm", slots: { driverId: "d1" } });
    expect(trips.assignDriver).not.toHaveBeenCalled();
    const done = await turn(ctxFor("owner"), "yes", r!.pending);
    expect(trips.assignDriver).toHaveBeenCalledWith(expect.objectContaining({ orgId: "org1" }), "l9", "d1");
    expect(done?.text).toContain("Maria Lopez is assigned");
  });

  it("asks who when the name is unknown and takes the answer", async () => {
    const r = await turn(ctxFor("owner"), "assign Bob to AS-7K2P9Q");
    expect(r?.pending).toMatchObject({ ask: "driver" });
    expect(replies(r)).toContain("Maria Lopez");
    const next = await turn(ctxFor("owner"), "John Smith", r!.pending);
    expect(next?.pending).toMatchObject({ stage: "confirm", slots: { driverId: "d2" } });
  });

  it("picks the only unassigned trip when no id is given", async () => {
    const r = await turn(ctxFor("owner"), "assign Maria");
    expect(r?.pending).toMatchObject({ slots: { publicId: "AS-7K2P9Q", driverId: "d1" } });
  });

  it("refuses loads that aren't the company's", async () => {
    access.loadWithRole.mockRejectedValue(new ActionError("Load not found."));
    const r = await turn(ctxFor("owner"), "assign Maria to AS-NOTOURS");
    expect(r?.text).toContain("can't find AS-NOTOURS");
    expect(r?.pending).toBeNull();
  });

  it("refuses loads past pickup", async () => {
    access.loadWithRole.mockResolvedValue({ load: { id: "l9", publicId: "AS-7K2P9Q", status: "in_transit", pickup: stop("Dallas", "TX"), dropoff: stop("Denver", "CO") }, role: "carrier" });
    const r = await turn(ctxFor("owner"), "assign Maria to AS-7K2P9Q");
    expect(r?.text).toContain("in transit");
    expect(r?.pending).toBeNull();
  });
});

describe("driver", () => {
  const trip = (publicId: string, status: string) => ({ id: "l" + publicId, publicId, title: "Trip", status, driverId: "u1", pickup: { ...stop("Dallas", "TX", "2026-12-10"), address: "1 Main St" }, dropoff: stop("Denver", "CO") });

  it("shows the next pickup", async () => {
    trips.listTrips.mockImplementation(async (_a: unknown, filter: string) => (filter === "upcoming" ? [trip("AS-7K2P9Q", "assigned")] : []));
    const r = await turn(ctxFor("driver"), "what's my next pickup?");
    expect(r?.text).toContain("AS-7K2P9Q");
    expect(links(r)).toContain("/app/trips/AS-7K2P9Q");
    expect(replies(r)).toContain("start trip AS-7K2P9Q");
  });

  it("starts a trip only after confirmation", async () => {
    trips.listTrips.mockImplementation(async (_a: unknown, filter: string) => (filter === "upcoming" ? [trip("AS-7K2P9Q", "assigned")] : []));
    access.loadWithRole.mockResolvedValue({ load: { id: "l9", publicId: "AS-7K2P9Q" }, role: "driver" });
    const r = await turn(ctxFor("driver"), "start trip");
    expect(r?.pending).toMatchObject({ kind: "trip_start", slots: { publicId: "AS-7K2P9Q" } });
    expect(trips.startTrip).not.toHaveBeenCalled();
    await turn(ctxFor("driver"), "yes", r!.pending);
    expect(access.loadWithRole).toHaveBeenCalledWith(expect.anything(), "AS-7K2P9Q", ["driver", "carrier"]);
    expect(trips.startTrip).toHaveBeenCalledWith(expect.anything(), "l9");
  });

  it("sends pickup and delivery confirmations to the trip page for photos", async () => {
    trips.listTrips.mockImplementation(async (_a: unknown, filter: string) => (filter === "active" ? [trip("AS-7K2P9Q", "en_route_to_pickup")] : []));
    const r = await turn(ctxFor("driver"), "picked up");
    expect(r?.text).toContain("photo");
    expect(links(r)).toEqual(["/app/trips/AS-7K2P9Q"]);
    expect(r?.pending).toBeNull();
  });

  it("explains a wrong-stage update", async () => {
    trips.listTrips.mockImplementation(async (_a: unknown, filter: string) => (filter === "active" ? [trip("AS-7K2P9Q", "en_route_to_pickup")] : []));
    const r = await turn(ctxFor("driver"), "delivered AS-7K2P9Q");
    expect(r?.text).toContain("on the way to pickup");
  });

  it("explains location sharing", async () => {
    trips.listTrips.mockResolvedValue([trip("AS-7K2P9Q", "in_transit")]);
    const r = await turn(ctxFor("driver"), "how does location sharing work?");
    expect(r?.text).toContain("Location sharing");
    expect(links(r)).toContain("/app/trips/AS-7K2P9Q");
  });

  it("handles drivers without a team", async () => {
    const r = await turn(ctxFor("driver", { orgId: null }), "what's my next pickup?");
    expect(r?.text).toContain("not on a carrier team");
    expect(trips.listTrips).not.toHaveBeenCalled();
  });
});
