import "server-only";
import { eq } from "drizzle-orm";
import { carrierFaq, paymentsFaq, safetyFaq, shipperFaq } from "@/components/marketing/company/faq-content";
import { listBoardLoads } from "@/features/board/queries";
import { fieldsOf } from "@/features/loads/spec";
import { tourMeta, welcomeTourFor } from "@/features/tours/ids";
import { cubicFeetForHome, estimateMove } from "@/components/marketing/tools/moving-cost-math";
import { formatUsd } from "@/lib/money";
import { ActionError } from "@/server/actions/safe-action";
import type { Actor } from "@/server/actor";
import { listCarrierBids, placeBid } from "@/server/bids/service";
import { db } from "@/server/db/client";
import { carrierProfile } from "@/server/db/schema";
import type { LoadStatus } from "@/server/db/schema/enums";
import { getLoadForCarrier, getShipperLoad, listShipperLoads } from "@/server/loads/service";
import { statusLabels } from "@/server/loads/transitions";
import { publishForShipper } from "@/server/matcher/funnel";
import { resolveRoute } from "@/server/matcher/geo";
import { buildMoveLoad, findMatches, priceCandidates, type InstantQuoteRecord } from "@/server/matcher/service";
import { userHidden } from "@/server/visibility";
import { loadWithRole } from "@/server/trips/access";
import { assignDriver, listOrgDrivers, listTrips, startTrip, trackingFor } from "@/server/trips/service";
import type { ViewerRole } from "@/server/viewer/viewer";
import { cannedReply, pick } from "./canned";
import { moverCardOf } from "./cards";
import { extractRoute, parseIntent, slotUpdates, type BidPick, type Intent, type MoveSlots } from "./intents";
import { nextStepFor } from "./tools";
import type { AssistantAction, PageContext, PendingAction, QuoteOption, ResultCard } from "./types";

export const PENDING_TTL_MS = 30 * 60_000;
const SERVICE_FEE = 1.1;

export type ScriptContext = { actor: Actor; role: ViewerRole; page: PageContext | null; now: Date };

export type ScriptReply = {
  intent: string;
  text: string;
  actions: AssistantAction[];
  tools: Array<{ name: string; label: string }>;
  steps: string[];
  plan: ScriptPlan | null;
  pending: PendingAction | null;
};

export type ScriptPlan = { title: string; items: Array<{ label: string; status: "pending" | "done" | "error" }> };

class Reply {
  text: string[] = [];
  actions: AssistantAction[] = [];
  tools: Array<{ name: string; label: string }> = [];
  steps: string[] = [];
  plan: ScriptPlan | null = null;
  pending: PendingAction | null = null;
  constructor(public intent: string) {}
  think(label: string) {
    if (!this.steps.includes(label)) this.steps.push(label);
    return this;
  }
  planned(title: string, labels: string[]) {
    this.plan = { title, items: labels.map((label) => ({ label, status: "pending" })) };
    return this;
  }
  progress(index: number, status: "done" | "error") {
    const item = this.plan?.items[index];
    if (item) item.status = status;
    return this;
  }
  say(line: string) {
    this.text.push(line);
    return this;
  }
  tool(name: string, label: string) {
    this.tools.push({ name, label });
    return this.think(label);
  }
  card(card: ResultCard) {
    this.actions.push({ type: "card", card });
    return this;
  }
  reply(label: string, text = label, tone: "primary" | "neutral" = "neutral") {
    this.actions.push({ type: "reply", label, text, tone });
    return this;
  }
  link(href: string, label: string) {
    this.actions.push({ type: "navigate", href, label });
    return this;
  }
  confirm(yesLabel: string) {
    return this.reply(yesLabel, "yes", "primary").reply("Edit", "edit").reply("Cancel", "cancel");
  }
  done(): ScriptReply {
    return { intent: this.intent, text: this.text.join("\n\n"), actions: this.actions, tools: this.tools, steps: this.steps, plan: this.plan, pending: this.pending };
  }
}

const place = (s: { city?: string | null; state?: string | null; postalCode?: string | null }) => [s.city, s.state].filter(Boolean).join(", ") || s.postalCode || "Unknown";
const isStaff = (role: ViewerRole) => role === "owner" || role === "dispatcher";
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const withFee = (cents: number) => Math.round(cents * SERVICE_FEE);
const firstName = (actor: Actor) => actor.name.split(" ")[0] || "there";
const errorText = (err: unknown) => (err instanceof ActionError ? err.message : "Something went wrong on our side. Try again in a moment.");

function prettyDate(iso: string | null | undefined) {
  if (!iso) return "flexible";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

const todayIso = (now: Date) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

function stamp(now: Date) {
  return now.toISOString();
}

export function isFresh(pending: PendingAction | null | undefined, now: Date): pending is PendingAction {
  return Boolean(pending && now.getTime() - new Date(pending.at).getTime() < PENDING_TTL_MS);
}

const knowledgeFor = (role?: ViewerRole) => (!role ? [...shipperFaq, ...carrierFaq, ...paymentsFaq, ...safetyFaq] : role === "shipper" ? [...shipperFaq, ...paymentsFaq, ...safetyFaq] : [...carrierFaq, ...safetyFaq, ...paymentsFaq]);

export function searchFaq(query: string, role?: ViewerRole) {
  const knowledge = knowledgeFor(role);
  const stem = (t: string) => (t.length > 3 && t.endsWith("s") && !t.endsWith("ss") ? t.slice(0, -1) : t);
  const synonyms: Record<string, string[]> = { fee: ["charge", "cost"], commission: ["charge", "fee"], price: ["cost", "charge"], escrow: ["charged", "escrow"], refund: ["cancel", "refund"], insurance: ["insur"], verified: ["verif"], verification: ["verif"], payout: ["paid", "payout"], paid: ["paid", "payout"] };
  const terms = [...new Set(query.toLowerCase().split(/\W+/).map(stem).flatMap((t) => [t, ...(synonyms[t] ?? [])]).filter((t) => t.length > 2 && !["the", "and", "how", "what", "does", "can", "you", "for", "are", "with", "when", "much"].includes(t)))];
  return knowledge
    .map((item) => {
      const q = item.question.toLowerCase();
      const hay = `${q} ${typeof item.answer === "string" ? item.answer.toLowerCase() : ""}`;
      return { item, score: terms.reduce((n, t) => n + (q.includes(t) ? 2 : hay.includes(t) ? 1 : 0), 0) };
    })
    .filter((s) => s.score >= 2 && typeof s.item.answer === "string")
    .sort((a, b) => b.score - a.score)
    .map((s) => ({ question: s.item.question, answer: s.item.answer as string, score: s.score }));
}

type RankableBid = { id: string; amountCents: number; fmcsaStatus: string | null; rating: number | null; reviews: number; completedLoads: number; carrierName: string; status: string };

export function rankBids<T extends RankableBid>(bids: T[]): T[] {
  const active = bids.filter((b) => b.status === "active");
  if (!active.length) return [];
  const min = Math.min(...active.map((b) => b.amountCents));
  const score = (b: T) => (min / b.amountCents) * 50 + (b.fmcsaStatus === "verified" ? 20 : 0) + (b.rating !== null && b.reviews > 0 ? b.rating * 4 : 8) + Math.min(b.completedLoads, 20) * 0.5;
  return [...active].sort((a, b) => score(b) - score(a) || a.amountCents - b.amountCents);
}

export function helpFor(role: ViewerRole) {
  const r = new Reply("help");
  if (role === "shipper") {
    r.say(
      [
        "Here's what I can do right away:",
        "- **Plan a move**: \"move 2 bedrooms from 10001 to 33101 on Dec 12\"",
        "- **Ship something else**: \"ship a car from Dallas, TX to Denver, CO\"",
        "- **Bids**: \"show bids on AS-7K2P9Q\", \"accept the cheapest bid\"",
        "- **Carriers**: \"find movers for AS-7K2P9Q\"",
        "- **Status**: \"where is my load?\"",
        "I always ask before posting or booking anything.",
      ].join("\n"),
    );
    r.reply("Plan a move", "I want to move").reply("My loads", "show my loads").reply("Show bids", "show my bids");
  } else if (isStaff(role)) {
    r.say(
      [
        "Here's what I can do right away:",
        "- **Find loads**: \"find loads from TX to CA\", \"open loads on my lanes\"",
        "- **Bid**: \"bid $1,200 on AS-7K2P9Q\"",
        "- **My bids**: \"show my bids\", \"won bids\"",
        "- **Drivers**: \"available drivers\", \"assign Maria to AS-7K2P9Q\"",
        "I always ask before placing a bid or assigning a driver.",
      ].join("\n"),
    );
    r.reply("Open loads", "find loads on my lanes").reply("My bids", "show my bids").reply("Available drivers", "available drivers");
  } else {
    r.say(
      [
        "Here's what I can do right away:",
        "- **Next pickup**: \"what's my next pickup?\"",
        "- **Start a trip**: \"start trip\"",
        "- **Picked up / delivered**: I'll open the trip so you can add photos",
        "- **Location sharing**: \"how does location sharing work?\"",
      ].join("\n"),
    );
    r.reply("Next pickup", "what's my next pickup").reply("Start trip", "start trip");
  }
  return r.done();
}

function askMoveSlot(r: Reply, slots: MoveSlots, now: Date): boolean {
  const ask = (slot: string, question: string) => {
    r.say(question);
    r.pending = { kind: "create_move", stage: "collect", ask: slot, slots, at: stamp(now) };
    return true;
  };
  if (!slots.from) return ask("from", "Where are you moving from? A ZIP code or city and state works, like 10001 or Austin, TX.");
  if (!slots.to) return ask("to", `Got it, from ${slots.from}. Where are you moving to?`);
  if (!slots.bedrooms) {
    ask("bedrooms", "How many bedrooms are you moving?");
    for (const n of [1, 2, 3, 4, 5]) r.reply(`${n} bed`, `${n} bedrooms`);
    return true;
  }
  if (!slots.date) {
    ask("date", "What day do you want to move? For example \"Dec 12\" or \"next Friday\".");
    return true;
  }
  if (slots.date < todayIso(now)) {
    slots.date = undefined;
    return ask("date", "That date has already passed. What day do you want to move?");
  }
  return false;
}

function moveRequest(slots: Required<Pick<MoveSlots, "from" | "to" | "bedrooms" | "date">> & MoveSlots) {
  return {
    moveType: slots.moveType ?? (slots.bedrooms <= 2 ? "apartment" : "house"),
    from: slots.from,
    to: slots.to,
    bedrooms: slots.bedrooms,
    pickupDate: slots.date,
    deliveryDate: "",
    packing: "none",
    unpacking: false,
    storage: false,
    storageMonths: 0,
    climateControlled: false,
    insurance: false,
    longTerm: false,
  } as const;
}

function shipperGuard(ctx: ScriptContext) {
  if (ctx.actor.accountType !== "shipper" || ctx.actor.orgId) return "Only customer accounts can post moves. Sign in with your customer account to book.";
  return null;
}

const usdWhole = (cents: number) => formatUsd(cents, true);
const postPlan = ["Create the load from your move details", "Publish it to verified movers", "Notify movers on this lane"];
const bookPlan = (name: string) => [`Recheck ${name}'s price`, "Create the load with this quote", `Reserve ${name}'s bid on it`, "Open the load page to pay the reservation"];

async function prepareMove(ctx: ScriptContext, slots: MoveSlots): Promise<ScriptReply> {
  const r = new Reply("create_move");
  const guard = shipperGuard(ctx);
  if (guard) return r.say(guard).done();
  if (askMoveSlot(r, slots, ctx.now)) return r.done();
  const full = slots as Required<Pick<MoveSlots, "from" | "to" | "bedrooms" | "date">> & MoveSlots;
  const result = await findMatches(moveRequest(full), await userHidden(ctx.actor.userId));
  if (!result.ok) {
    r.think(`Looking up ${result.field === "from" ? full.from : full.to}`);
    const field = result.field;
    const next = { ...slots, [field]: undefined };
    r.say(`${result.message}`);
    r.pending = { kind: "create_move", stage: "collect", ask: field, slots: next, at: stamp(ctx.now) };
    return r.done();
  }
  const { route, matches, volumeCuFt } = result;
  const miles = Math.round(route.miles).toLocaleString("en-US");
  r.think(`Resolving ${full.from} → ${route.from}`).think(`Resolving ${full.to} → ${route.to}`).think(`Pricing ${volumeCuFt.toLocaleString("en-US")} ft³ over ${miles} mi`);
  if (matches.length) r.think(matches.length === 1 ? "Checking 1 mover's rate card" : `Checking ${matches.length} movers' rate cards`).think("Ranking by total price");
  r.say(`**${full.bedrooms}-bedroom move** from ${route.from} to ${route.to}, about ${miles} miles${route.method === "estimated" ? " (estimated)" : ""}, on ${prettyDate(full.date)}. Estimated volume ${volumeCuFt.toLocaleString("en-US")} ft³.`);
  const top = matches.slice(0, 3);
  const quotes: QuoteOption[] = top.map((m) => ({ orgId: m.carrierOrgId, name: m.name, carrierCents: m.carrierCents, shipperTotalCents: m.shipperTotalCents, reserveCents: m.platformFeeCents }));
  if (quotes.length) {
    r.say(`I found ${plural(matches.length, "mover")} with instant prices. Book one to reserve it now, or post the move so more verified movers can bid. You only pay the reservation on the load page, after you confirm.`);
    top.forEach((m, i) => r.actions.push(moverCardOf(m, i)));
  } else {
    r.say("No movers have instant prices for this route yet. Post the move and verified movers will send bids, usually within a day.");
  }
  r.planned("Plan if you post for bids", postPlan);
  r.reply("Post for bids", "post for bids", quotes.length ? "neutral" : "primary").reply("Edit", "edit").reply("Cancel", "cancel");
  r.pending = { kind: "create_move", stage: "confirm", slots: full, quotes, at: stamp(ctx.now) };
  return r.done();
}

function confirmBook(ctx: ScriptContext, pending: Extract<PendingAction, { kind: "create_move" }>, index: number): ScriptReply {
  const r = new Reply("create_move.book_preview");
  const chosen = pending.quotes?.[index];
  if (!chosen) return r.say(`There's no quote #${index + 1}. Pick one of the movers above, or post the move for bids.`).reply("Post for bids", "post for bids").done();
  const reserve = chosen.reserveCents ?? Math.max(0, chosen.shipperTotalCents - chosen.carrierCents);
  r.think(`Getting ${chosen.name}'s quote ready`);
  r.say(`Book **${chosen.name}** for ${formatUsd(chosen.shipperTotalCents)} total? You reserve them with ${formatUsd(reserve)} on the load page and pay the rest on delivery. I'll create the load first, and nothing is charged until you confirm payment there.`);
  r.planned(`Plan to book ${chosen.name}`, bookPlan(chosen.name));
  r.reply(`Yes, book for ${usdWhole(chosen.shipperTotalCents)}`, "yes", "primary").reply("Post for bids instead", "post for bids").reply("Cancel", "cancel");
  r.pending = { ...pending, stage: "confirm", choice: index, at: stamp(ctx.now) };
  return r.done();
}

async function executeMove(ctx: ScriptContext, pending: Extract<PendingAction, { kind: "create_move" }>, bookIndex: number | null): Promise<ScriptReply> {
  const r = new Reply(bookIndex === null ? "create_move.post" : "create_move.book");
  const guard = shipperGuard(ctx);
  if (guard) return r.say(guard).done();
  const slots = pending.slots as Required<Pick<MoveSlots, "from" | "to" | "bedrooms" | "date">> & MoveSlots;
  const req = moveRequest(slots);
  const chosen = bookIndex === null ? null : pending.quotes?.[bookIndex];
  if (bookIndex !== null && !chosen) return r.say(`There's no quote #${bookIndex + 1}. Pick one of the movers above.`).done();
  r.think("Confirming your request");
  if (chosen) r.planned(`Booking ${chosen.name}`, bookPlan(chosen.name));
  else r.planned("Posting your move", postPlan);
  let step = 0;
  try {
    const route = await resolveRoute(req.from, req.to);
    if ("error" in route) {
      r.progress(0, "error");
      return r.say("I couldn't find one of those places anymore. Tell me the ZIP codes again.").done();
    }
    let quote: InstantQuoteRecord | null = null;
    if (chosen && bookIndex !== null) {
      r.tool("price_check", `Checking ${chosen.name}'s price`);
      const [priced] = await priceCandidates(req, route, chosen.orgId, await userHidden(ctx.actor.userId));
      if (!priced) {
        r.progress(0, "error");
        return r.say(`${chosen.name} can't quote this move instantly anymore. You can still post it for bids.`).reply("Post for bids", "post for bids", "primary").done();
      }
      if (priced.carrierCents !== chosen.carrierCents) {
        r.progress(0, "error");
        const quotes = (pending.quotes ?? []).map((q, i) => (i === bookIndex ? { ...q, carrierCents: priced.carrierCents, shipperTotalCents: priced.shipperTotalCents, reserveCents: priced.platformFeeCents } : q));
        r.say(`${chosen.name}'s price changed to ${formatUsd(priced.shipperTotalCents)} with the fee. Book at the new price?`);
        r.reply(`Book at ${usdWhole(priced.shipperTotalCents)}`, "yes", "primary").reply("Post for bids", "post for bids").reply("Cancel", "cancel");
        r.pending = { ...pending, quotes, choice: bookIndex, at: stamp(ctx.now) };
        return r.done();
      }
      r.progress(step++, "done");
      quote = { carrierOrgId: priced.carrierOrgId, carrierName: priced.name, carrierCents: priced.carrierCents, lines: priced.lines, miles: route.miles, distanceMethod: route.method, volumeCuFt: buildMoveLoad(req, route, null).estimatedVolumeCuFt, quotedAt: new Date().toISOString() };
    }
    r.tool("post_move", quote ? "Creating the load with this quote" : "Creating your load");
    const href = await publishForShipper({ id: ctx.actor.userId, email: ctx.actor.email }, buildMoveLoad(req, route, quote));
    while (step < (r.plan?.items.length ?? 0)) r.progress(step++, "done");
    const publicId = href.match(/AS-[A-Z0-9]+/)?.[0] ?? "";
    const loadHref = publicId ? href : "/app/loads";
    r.say(quote ? `Done. **${publicId}** is created with ${quote.carrierName}'s bid reserved for you. Open it to pay the reservation. Nothing is charged until you confirm payment there.` : `Done. **${publicId}** is posted and verified movers can bid now. Ask me for the bids anytime, or watch for a notification.`);
    r.card({ eyebrow: quote ? "Load created · mover reserved" : "Load posted", title: publicId, subtitle: `${place({ city: route.origin.city, state: route.origin.state })} → ${place({ city: route.destination.city, state: route.destination.state })}`, lines: [`Move date ${prettyDate(slots.date)}`, `${slots.bedrooms}-bedroom ${slots.moveType ?? "home"}`], href: loadHref, hrefLabel: quote ? "Review and pay" : "Open load" });
    return r.done();
  } catch (err) {
    r.progress(step, "error");
    return r.say(errorText(err)).done();
  }
}

function draftLoad(ctx: ScriptContext, intent: Extract<Intent, { kind: "draft_load" }>): ScriptReply {
  const r = new Reply("draft_load");
  const guard = shipperGuard(ctx);
  if (guard) return r.say(guard).done();
  const isZip = (v?: string) => (v && /^\d{5}$/.test(v) ? v : undefined);
  const split = (v?: string) => {
    if (!v || isZip(v)) return {};
    const [city, state] = v.split(/,\s*|\s+(?=[A-Za-z]{2}$)/);
    return { city: city?.trim(), state: state && state.length === 2 ? state.toUpperCase() : undefined };
  };
  const notes = [intent.weightLb ? `About ${intent.weightLb.toLocaleString("en-US")} lb.` : null].filter(Boolean).join(" ");
  r.actions.push({
    type: "prefill_load",
    label: "Review and post this load",
    prefill: {
      category: intent.category,
      pickup: { ...split(intent.from), postalCode: isZip(intent.from), date: intent.date },
      dropoff: { ...split(intent.to), postalCode: isZip(intent.to) },
      details: intent.weightLb && fieldsOf(intent.category).some((f) => f.name === "weight") ? { weight: intent.weightLb } : undefined,
      notes: notes || undefined,
    },
  });
  r.say("I filled in a load form with what you told me. Check the item details, add anything missing, and post it to get bids from verified carriers.");
  return r.done();
}

async function resolveShipperLoad(ctx: ScriptContext, publicId: string | undefined, r: Reply, want: "bids" | "any") {
  const id = publicId ?? ctx.page?.publicId;
  if (id) return id;
  r.tool("list_my_loads", "Looking up your loads");
  const loads = await listShipperLoads(ctx.actor, "active");
  const candidates = want === "bids" ? loads.filter((l) => l.bids > 0) : loads;
  if (candidates.length === 1) return candidates[0]!.publicId;
  if (!loads.length) {
    r.say("You don't have active loads. Tell me what you need to move and I'll set it up, like \"move 2 bedrooms from 10001 to 33101 on Dec 12\".");
    return null;
  }
  r.say(want === "bids" && !candidates.length ? "None of your active loads has bids yet. Most loads get their first bids within a day." : "Which load? Pick one:");
  for (const l of (candidates.length ? candidates : loads).slice(0, 5)) r.reply(`${l.publicId} · ${place(l.pickup)} → ${place(l.dropoff)}`.slice(0, 60), want === "bids" ? `show bids on ${l.publicId}` : `status of ${l.publicId}`);
  return null;
}

function bidCard(b: { carrierName: string; amountCents: number; fmcsaStatus: string | null; rating: number | null; reviews: number; completedLoads: number; estimatedPickupAt: Date | null; estimatedDeliveryAt: Date | null }, rank: number): ResultCard {
  return {
    eyebrow: `#${rank}`,
    title: b.carrierName,
    subtitle: `${formatUsd(b.amountCents)} bid · ${formatUsd(withFee(b.amountCents))} with the fee`,
    lines: [
      b.fmcsaStatus === "verified" ? "FMCSA verified" : "Not verified yet",
      b.rating && b.reviews ? `Rated ${b.rating} from ${plural(b.reviews, "review")}` : "No reviews yet",
      `${plural(b.completedLoads, "completed load")}`,
      b.estimatedPickupAt ? `Pickup ${prettyDate(b.estimatedPickupAt.toISOString())}, delivery ${prettyDate(b.estimatedDeliveryAt?.toISOString())}` : "",
    ].filter(Boolean),
  };
}

async function showBids(ctx: ScriptContext, publicId: string | undefined): Promise<ScriptReply> {
  const r = new Reply("show_bids");
  const id = await resolveShipperLoad(ctx, publicId, r, "bids");
  if (!id) return r.done();
  r.tool("get_my_load", "Reading the load");
  const data = await getShipperLoad(ctx.actor, id);
  if (!data) return r.say(`I can't find ${id} on your account.`).done();
  const ranked = rankBids(data.bids);
  if (!ranked.length) return r.say(`${id} has no active bids yet. Most loads get their first bids within a day.`).link(`/app/loads/${id}`, "Open load").done();
  r.say(`${id} has ${ranked.length} active bid${ranked.length === 1 ? "" : "s"}, best value first. I weigh price, verification, rating and completed loads.`);
  ranked.slice(0, 5).forEach((b, i) => r.card(bidCard(b, i + 1)));
  r.reply(`Accept #1 · ${ranked[0]!.carrierName}`.slice(0, 40), `accept bid 1 on ${id}`, "primary");
  r.link(`/app/loads/${id}#bids`, "Compare on the load page");
  return r.done();
}

async function findCarriers(ctx: ScriptContext, publicId: string | undefined): Promise<ScriptReply> {
  const r = new Reply("find_carriers");
  const id = await resolveShipperLoad(ctx, publicId, r, "any");
  if (!id) return r.done();
  r.tool("get_my_load", "Reading the load");
  const data = await getShipperLoad(ctx.actor, id);
  if (!data) return r.say(`I can't find ${id} on your account.`).done();
  const ranked = rankBids(data.bids);
  const moveRequestStored = (data.load.details as { moveRequest?: { bedrooms?: number; moveType?: MoveSlots["moveType"] } }).moveRequest;
  const from = data.load.pickup.postalCode || place(data.load.pickup);
  const to = data.load.dropoff.postalCode || place(data.load.dropoff);
  if (moveRequestStored?.bedrooms && data.load.pickup.windowStart) {
    r.tool("find_matches", "Finding movers for this route");
    const result = await findMatches(moveRequest({ from, to, bedrooms: moveRequestStored.bedrooms, date: data.load.pickup.windowStart.slice(0, 10) < todayIso(ctx.now) ? todayIso(ctx.now) : data.load.pickup.windowStart.slice(0, 10), moveType: moveRequestStored.moveType }), await userHidden(ctx.actor.userId));
    if (result.ok && result.matches.length) {
      r.say(`Movers with instant prices for ${id}, best match first:`);
      result.matches.slice(0, 3).forEach((m, i) => r.card({ eyebrow: `#${i + 1}`, title: m.name, subtitle: `${formatUsd(m.shipperTotalCents)} total with the fee`, lines: [m.verified ? "FMCSA verified" : "Verification in review", m.rating ? `Rated ${m.rating} from ${plural(m.reviewCount, "review")}` : "New on AllShip", `${plural(m.completedLoads, "completed load")}`] }));
    }
  }
  if (ranked.length) {
    r.say(`Carriers who already bid on ${id}, ranked by price, verification, rating and completed loads:`);
    ranked.slice(0, 3).forEach((b, i) => r.card(bidCard(b, i + 1)));
    r.reply(`Accept #1 · ${ranked[0]!.carrierName}`.slice(0, 40), `accept bid 1 on ${id}`, "primary");
  } else if (!r.actions.length) {
    r.say(data.load.status === "open" ? `No carriers have bid on ${id} yet. Verified carriers on this lane see it on the load board and most loads get bids within a day.` : `${id} is ${statusLabels[data.load.status].toLowerCase()}, so it isn't taking bids.`);
  }
  r.link(`/app/loads/${id}`, "Open load");
  return r.done();
}

function shipperNextStep(status: LoadStatus) {
  switch (status) {
    case "draft":
      return "It's a draft. Post it to start getting bids.";
    case "open":
      return "It's taking bids. Accept one when you're ready.";
    case "awaiting_payment":
      return "You accepted a bid. Finish payment to book the carrier.";
    case "booked":
      return "The carrier is booked and will assign a driver.";
    case "assigned":
      return "A driver is assigned. You'll see live location once they head to pickup.";
    case "en_route_to_pickup":
      return "You can follow the driver live on the load page.";
    case "in_transit":
      return "It's loaded and on the road. Follow it live on the load page.";
    case "delivered":
      return "It was delivered. Confirm delivery to release payment, or report a problem within 72 hours.";
    case "disputed":
      return "Our team is reviewing the dispute. Add any details in the load chat.";
    default:
      return "";
  }
}

const motionOrder: LoadStatus[] = ["in_transit", "en_route_to_pickup", "delivered", "assigned", "booked", "awaiting_payment", "disputed", "open", "draft"];

async function statusOverview(ctx: ScriptContext): Promise<ScriptReply | null> {
  const loads = await listShipperLoads(ctx.actor, "active");
  if (loads.length < 2) return null;
  const sorted = [...loads].sort((a, b) => motionOrder.indexOf(a.status as LoadStatus) - motionOrder.indexOf(b.status as LoadStatus));
  const r = new Reply("load_status.overview").tool("list_my_loads", "Looking up your loads");
  const lines = sorted.slice(0, 6).map((l) => {
    const status = l.status as LoadStatus;
    const extra = status === "open" ? ` ${l.bids} bid${l.bids === 1 ? "" : "s"} so far.` : ` ${shipperNextStep(status)}`;
    return `- **${l.publicId}** ${place(l.pickup)} → ${place(l.dropoff)}: ${statusLabels[status].toLowerCase()}.${extra}`.trimEnd();
  });
  r.say(`Here's where your ${loads.length} active loads stand:\n\n${lines.join("\n")}`);
  sorted.slice(0, 3).forEach((l) => r.reply(`Details · ${l.publicId}`, `status of ${l.publicId}`));
  return r.done();
}

async function loadStatus(ctx: ScriptContext, publicId: string | undefined): Promise<ScriptReply> {
  const r = new Reply("load_status");
  if (!publicId && !ctx.page?.publicId) {
    const overview = await statusOverview(ctx);
    if (overview) return overview;
  }
  const id = await resolveShipperLoad(ctx, publicId, r, "any");
  if (!id) return r.done();
  r.tool("get_my_load", "Reading the load");
  const data = await getShipperLoad(ctx.actor, id);
  if (!data) return r.say(`I can't find ${id} on your account.`).done();
  const l = data.load;
  const lines = [`${place(l.pickup)} → ${place(l.dropoff)}`, `Pickup ${prettyDate(l.pickup.windowStart)}`];
  if (data.carrier) lines.push(`Carrier: ${data.carrier.name}`);
  if (["en_route_to_pickup", "in_transit"].includes(l.status)) {
    const tracking = await trackingFor(ctx.actor, l.id, 1).catch(() => null);
    const last = tracking?.points.at(-1);
    if (last) lines.push(`Last location update ${new Date(last.recordedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" })} CT`);
  }
  const active = data.bids.filter((b) => b.status === "active").length;
  if (l.status === "open") lines.push(`${active} active bid${active === 1 ? "" : "s"}`);
  r.say(`**${id}** is ${statusLabels[l.status].toLowerCase()}. ${shipperNextStep(l.status)}`.trim());
  r.card({ eyebrow: statusLabels[l.status], title: l.title, lines, href: `/app/loads/${id}`, hrefLabel: ["en_route_to_pickup", "in_transit"].includes(l.status) ? "Track live" : "Open load" });
  if (l.status === "open" && active) r.reply("Show bids", `show bids on ${id}`);
  return r.done();
}

async function myLoads(ctx: ScriptContext): Promise<ScriptReply> {
  const r = new Reply("my_loads").tool("list_my_loads", "Looking up your loads");
  const loads = await listShipperLoads(ctx.actor, "active");
  if (!loads.length) return r.say("You don't have active loads. Tell me what you need to move, like \"move 2 bedrooms from 10001 to 33101 on Dec 12\".").done();
  r.say(`You have ${loads.length} active load${loads.length === 1 ? "" : "s"}:\n\n${loads.slice(0, 10).map((l) => `- **${l.publicId}** ${place(l.pickup)} → ${place(l.dropoff)}: ${statusLabels[l.status as LoadStatus]}, ${l.bids} bid${l.bids === 1 ? "" : "s"}${l.lowestBidCents ? `, lowest ${formatUsd(l.lowestBidCents)}` : ""}`).join("\n")}`);
  return r.done();
}

export function pickBid<T extends RankableBid>(ranked: T[], pick: BidPick): T | null {
  if (pick.carrier) {
    const needle = pick.carrier.toLowerCase();
    const hit = ranked.find((b) => b.carrierName.toLowerCase().includes(needle) || needle.includes(b.carrierName.toLowerCase()));
    if (hit) return hit;
  }
  if (pick.cheapest) return [...ranked].sort((a, b) => a.amountCents - b.amountCents)[0] ?? null;
  if (pick.rank) return ranked[pick.rank - 1] ?? null;
  return ranked.length === 1 ? ranked[0]! : null;
}

async function prepareAccept(ctx: ScriptContext, publicId: string | undefined, pick: BidPick): Promise<ScriptReply> {
  const r = new Reply("accept_bid");
  if (ctx.actor.accountType !== "shipper") return r.say("Only shipper accounts can accept bids.").done();
  const id = await resolveShipperLoad(ctx, publicId, r, "bids");
  if (!id) return r.done();
  r.tool("get_my_load", "Reading the load");
  const data = await getShipperLoad(ctx.actor, id);
  if (!data) return r.say(`I can't find ${id} on your account.`).done();
  if (data.load.status !== "open" && data.load.status !== "awaiting_payment") return r.say(`${id} is ${statusLabels[data.load.status].toLowerCase()}, so it isn't taking bids.`).done();
  const ranked = rankBids(data.bids);
  if (!ranked.length) return r.say(`${id} has no active bids to accept yet.`).done();
  const chosen = pickBid(ranked, pick);
  if (!chosen) {
    r.say(`Which bid on ${id} do you want to accept?`);
    ranked.slice(0, 4).forEach((b, i) => r.reply(`#${i + 1} ${b.carrierName} · ${formatUsd(b.amountCents, true)}`.slice(0, 48), `accept bid ${i + 1} on ${id}`));
    return r.done();
  }
  r.card(bidCard(chosen, ranked.indexOf(chosen) + 1));
  r.say(`Accept ${chosen.carrierName}'s bid of ${formatUsd(chosen.amountCents)} (${formatUsd(withFee(chosen.amountCents))} with the service fee)? I'll take you to the load page to pay into escrow. Nothing is charged until you confirm payment there.`);
  r.planned("Plan", ["Check the bid is still active", "Open the load page with this bid selected", "You confirm payment there"]);
  r.confirm("Yes, go to payment");
  r.pending = { kind: "accept_bid", stage: "confirm", slots: { publicId: id, bidId: chosen.id }, at: stamp(ctx.now) };
  return r.done();
}

async function executeAccept(ctx: ScriptContext, pending: Extract<PendingAction, { kind: "accept_bid" }>): Promise<ScriptReply> {
  const r = new Reply("accept_bid.handoff");
  r.planned("Accepting the bid", ["Check the bid is still active", "Open the load page with this bid selected", "You confirm payment there"]);
  r.tool("get_my_load", "Checking the bid");
  const data = await getShipperLoad(ctx.actor, pending.slots.publicId);
  const target = data?.bids.find((b) => b.id === pending.slots.bidId && b.status === "active");
  if (!data || !target) return r.progress(0, "error").say("That bid isn't available anymore. Ask me to show the current bids.").done();
  r.progress(0, "done").progress(1, "done");
  r.say(`Open the load page to accept ${target.carrierName}'s bid and pay. Your card is charged only when you confirm there, and the money stays in escrow until delivery.`);
  r.link(`/app/loads/${pending.slots.publicId}?bid=${target.id}#bids`, "Review and pay");
  return r.done();
}

function carrierGuard(ctx: ScriptContext) {
  if (!ctx.actor.orgId || !isStaff(ctx.role)) return "Only carrier owners and dispatchers can do this.";
  return null;
}

async function findLoads(ctx: ScriptContext, intent: Extract<Intent, { kind: "find_loads" }>): Promise<ScriptReply> {
  const r = new Reply("find_loads");
  const guard = carrierGuard(ctx);
  if (guard) return r.say(guard).done();
  r.tool("search_open_loads", "Searching the load board");
  let rows = await listBoardLoads({ categories: intent.categories, from: intent.fromState ?? null, to: intent.toState ?? null, sort: "newest" }, ctx.actor.orgId);
  let lanes: string[] = [];
  if (intent.myLanes || (!intent.fromState && !intent.toState && !intent.categories.length)) {
    const [profile] = await db.select({ states: carrierProfile.serviceStates }).from(carrierProfile).where(eq(carrierProfile.orgId, ctx.actor.orgId!)).limit(1);
    lanes = profile?.states ?? [];
    if (lanes.length) rows = rows.filter((row) => lanes.includes(row.pickupState ?? "") || lanes.includes(row.dropoffState ?? ""));
  }
  const filters = [intent.fromState && `from ${intent.fromState}`, intent.toState && `to ${intent.toState}`, intent.categories.length && intent.categories.map((c) => c.replace(/_/g, " ")).join(", "), lanes.length && `in your states (${lanes.join(", ")})`].filter(Boolean).join(", ");
  if (!rows.length) return r.say(`No open loads${filters ? ` ${filters}` : ""} right now. Try a wider search, like "find loads from TX".`).link("/app/board", "Open the load board").done();
  r.say(`${rows.length} open load${rows.length === 1 ? "" : "s"}${filters ? ` ${filters}` : ""}. Newest first:`);
  for (const row of rows.slice(0, 5)) {
    r.card({
      eyebrow: row.category.replace(/_/g, " "),
      title: `${row.publicId} · ${row.title}`.slice(0, 90),
      subtitle: `${place({ city: row.pickupCity, state: row.pickupState })} → ${place({ city: row.dropoffCity, state: row.dropoffState })}`,
      lines: [`Pickup ${prettyDate(row.pickupStart)}`, row.targetPriceCents ? `Target ${formatUsd(row.targetPriceCents)}` : "", `${row.bids} bid${row.bids === 1 ? "" : "s"}`, row.myBidCents ? `Your bid ${formatUsd(row.myBidCents)}` : ""].filter(Boolean),
      href: `/app/board/${row.publicId}`,
      hrefLabel: "Open",
    });
  }
  r.reply(`Bid on ${rows[0]!.publicId}`, `bid on ${rows[0]!.publicId}`);
  return r.done();
}

function bidMessage(title: string, from: string, to: string, pickup: string, delivery: string) {
  const text = `We can handle ${title} from ${from} to ${to}. Pickup ${prettyDate(pickup)}, delivery by ${prettyDate(delivery)}. Our team is insured and FMCSA registered, and we'll confirm the details in the load chat after booking.`;
  return text.length >= 80 ? text : `${text} We keep you updated at every step.`;
}

async function prepareBid(ctx: ScriptContext, slots: Extract<PendingAction, { kind: "place_bid" }>["slots"]): Promise<ScriptReply> {
  const r = new Reply("place_bid");
  const guard = carrierGuard(ctx);
  if (guard) return r.say(guard).done();
  if (ctx.actor.accountType !== "carrier") return r.say("Only carrier accounts can bid.").done();
  if (!ctx.actor.carrierVerified && !(process.env.NODE_ENV !== "production" && process.env.ALLOW_UNVERIFIED_CARRIERS === "1")) return r.say("Your company needs a verified USDOT and MC record before it can bid.").link("/app/settings", "Open company settings").done();
  slots.publicId ??= ctx.page?.publicId;
  if (!slots.publicId) {
    r.say("Which load do you want to bid on? Send the load ID, like AS-7K2P9Q.");
    r.pending = { kind: "place_bid", stage: "collect", ask: "publicId", slots, at: stamp(ctx.now) };
    return r.done();
  }
  r.tool("get_open_load", "Reading the load");
  const data = await getLoadForCarrier(ctx.actor, slots.publicId);
  if (!data || data.load.status !== "open") return r.say(`${slots.publicId} isn't open for bids or isn't visible to your company.`).done();
  const l = data.load;
  if (!slots.amount) {
    r.say(`**${l.publicId}** ${l.title}, ${place(l.pickup)} → ${place(l.dropoff)}, pickup ${prettyDate(l.pickup.windowStart)}. ${data.bidCount} competing bid${data.bidCount === 1 ? "" : "s"}${l.targetPriceCents ? `, shipper target ${formatUsd(l.targetPriceCents)}` : ""}. How much do you want to receive? The shipper pays your amount plus the 10% fee.`);
    if (l.targetPriceCents) r.reply(`Bid ${formatUsd(l.targetPriceCents, true)}`, `$${Math.round(l.targetPriceCents / 100)}`);
    r.pending = { kind: "place_bid", stage: "collect", ask: "amount", slots, at: stamp(ctx.now) };
    return r.done();
  }
  if (slots.amount < 25) {
    r.say("Bids start at $25. How much do you want to receive?");
    r.pending = { kind: "place_bid", stage: "collect", ask: "amount", slots: { ...slots, amount: undefined }, at: stamp(ctx.now) };
    return r.done();
  }
  const fallbackPickup = l.pickup.windowStart?.slice(0, 10) && l.pickup.windowStart.slice(0, 10) >= todayIso(ctx.now) ? l.pickup.windowStart.slice(0, 10) : todayIso(new Date(ctx.now.getTime() + 86_400_000));
  slots.pickupDate ??= fallbackPickup;
  const dropoff = (l.dropoff.windowStart ?? l.dropoff.windowEnd ?? "").slice(0, 10);
  slots.deliveryDate ??= dropoff && dropoff >= slots.pickupDate ? dropoff : slots.pickupDate;
  if (slots.deliveryDate < slots.pickupDate) slots.deliveryDate = slots.pickupDate;
  const cents = Math.round(slots.amount * 100);
  r.card({ eyebrow: `Bid on ${l.publicId}`, title: `${formatUsd(cents)} you receive`, subtitle: `Shipper pays ${formatUsd(withFee(cents))} with the fee`, lines: [`${place(l.pickup)} → ${place(l.dropoff)}`, `Pickup ${prettyDate(slots.pickupDate)}, delivery ${prettyDate(slots.deliveryDate)}`, data.myBid?.status === "active" ? `Replaces your current bid of ${formatUsd(data.myBid.amountCents)}` : ""].filter(Boolean) });
  r.say(`Place this bid on ${l.publicId}? I'll include a short professional message the shipper sees. You can change the dates by telling me, like "pickup Dec 3, delivery Dec 6".`);
  r.planned("Plan", ["Check the load is still open", "Place your bid with a short message", "Notify the shipper"]);
  r.confirm(data.myBid?.status === "active" ? "Yes, update bid" : "Yes, place bid");
  r.pending = { kind: "place_bid", stage: "confirm", slots, at: stamp(ctx.now) };
  return r.done();
}

async function executeBid(ctx: ScriptContext, pending: Extract<PendingAction, { kind: "place_bid" }>): Promise<ScriptReply> {
  const r = new Reply("place_bid.submit");
  const { publicId, amount, pickupDate, deliveryDate } = pending.slots;
  if (!publicId || !amount || !pickupDate || !deliveryDate) return r.say("I lost some of the bid details. Start again, like \"bid $1,200 on AS-7K2P9Q\".").done();
  r.planned(`Bidding on ${publicId}`, ["Check the load is still open", "Place your bid with a short message", "Notify the shipper"]);
  try {
    r.tool("get_open_load", `Checking ${publicId} is still open`);
    const data = await getLoadForCarrier(ctx.actor, publicId);
    if (!data || data.load.status !== "open") return r.progress(0, "error").say(`${publicId} isn't taking bids anymore.`).done();
    r.progress(0, "done");
    r.tool("place_bid", "Placing your bid");
    const result = await placeBid(ctx.actor, { loadId: data.load.id, amount, estimatedPickupAt: pickupDate, estimatedDeliveryAt: deliveryDate, message: bidMessage(data.load.title, place(data.load.pickup), place(data.load.dropoff), pickupDate, deliveryDate), aiAssisted: true });
    r.progress(1, "done").progress(2, "done");
    r.say(`${result.updated ? "Updated" : "Placed"} your bid of ${formatUsd(Math.round(amount * 100))} on ${publicId}. The shipper was notified. I'll let you know if it's accepted.`);
    r.link(`/app/board/${publicId}`, "Open load");
    return r.done();
  } catch (err) {
    return r.progress(1, "error").say(errorText(err)).done();
  }
}

async function listBids(ctx: ScriptContext, filter: "active" | "won" | "closed"): Promise<ScriptReply> {
  const r = new Reply("list_bids");
  const guard = carrierGuard(ctx);
  if (guard) return r.say(guard).done();
  r.tool("list_my_bids", "Looking up your bids");
  const rows = await listCarrierBids(ctx.actor, filter);
  const word = filter === "won" ? "won" : filter === "closed" ? "closed" : "active";
  if (!rows.length) return r.say(`You don't have ${word} bids.${filter === "active" ? " Ask me to find open loads on your lanes." : ""}`).reply("Find loads", "find loads on my lanes").done();
  r.say(`Your ${word} bids (${rows.length}):\n\n${rows.slice(0, 10).map((b) => `- **${b.loadPublicId}** ${place(b.pickup)} → ${place(b.dropoff)}: ${formatUsd(b.amountCents)}, load ${statusLabels[b.loadStatus].toLowerCase()}`).join("\n")}`);
  r.link("/app/bids", "Open my bids");
  return r.done();
}

async function teamDrivers(ctx: ScriptContext) {
  const [members, upcoming, active] = await Promise.all([listOrgDrivers(ctx.actor.orgId!), listTrips(ctx.actor, "upcoming"), listTrips(ctx.actor, "active")]);
  const busy = new Map<string, string[]>();
  for (const t of [...active, ...upcoming]) if (t.driverId) busy.set(t.driverId, [...(busy.get(t.driverId) ?? []), t.publicId]);
  return { members, upcoming, busy };
}

async function findDriver(ctx: ScriptContext): Promise<ScriptReply> {
  const r = new Reply("find_driver");
  const guard = carrierGuard(ctx);
  if (guard) return r.say(guard).done();
  r.tool("list_drivers", "Checking your team");
  const { members, upcoming, busy } = await teamDrivers(ctx);
  const drivers = members.filter((m) => m.role === "driver");
  if (!drivers.length) return r.say("You don't have drivers on your team yet. Invite one from the Team page.").link("/app/team", "Open team").done();
  const free = drivers.filter((d) => !busy.has(d.userId));
  r.say(free.length ? `${free.length} of ${drivers.length} driver${drivers.length === 1 ? " is" : "s are"} free right now:` : `All ${drivers.length} drivers have trips right now.`);
  for (const d of [...free, ...drivers.filter((x) => busy.has(x.userId))].slice(0, 6)) {
    const trips = busy.get(d.userId);
    r.card({ eyebrow: trips ? "On a trip" : "Available", title: d.name, lines: trips ? [`Trips: ${trips.join(", ")}`] : ["No booked or active trips"] });
  }
  const unassigned = upcoming.find((t) => !t.driverId) ?? (ctx.page?.publicId ? upcoming.find((t) => t.publicId === ctx.page?.publicId) : undefined);
  if (unassigned && free[0]) r.reply(`Assign ${free[0].name.split(" ")[0]} to ${unassigned.publicId}`, `assign ${free[0].name} to ${unassigned.publicId}`, "primary");
  return r.done();
}

function matchMember<T extends { name: string; role: string }>(members: T[], query: string) {
  const q = query.toLowerCase().trim();
  const exact = members.filter((m) => m.name.toLowerCase() === q);
  if (exact.length) return exact;
  const first = members.filter((m) => m.name.toLowerCase().split(/\s+/).some((part) => part === q || (q.length >= 3 && part.startsWith(q))));
  if (first.length) return first;
  return members.filter((m) => m.name.toLowerCase().includes(q));
}

async function prepareAssign(ctx: ScriptContext, slots: Extract<PendingAction, { kind: "assign_driver" }>["slots"]): Promise<ScriptReply> {
  const r = new Reply("assign_driver");
  const guard = carrierGuard(ctx);
  if (guard) return r.say(guard).done();
  slots.publicId ??= ctx.page?.publicId;
  r.tool("list_drivers", "Checking your team");
  const { members, upcoming, busy } = await teamDrivers(ctx);
  if (!slots.publicId) {
    const open = upcoming.filter((t) => !t.driverId);
    if (open.length === 1) slots.publicId = open[0]!.publicId;
    else if (!open.length && !slots.driver) {
      r.say(upcoming.length ? `All ${upcoming.length} upcoming trip${upcoming.length === 1 ? " has" : "s have"} a driver: ${upcoming.slice(0, 5).map((t) => `${t.publicId} (${t.driverName ?? "assigned"})`).join(", ")}. To swap one, say "assign <name> to <load ID>".` : "You don't have booked trips waiting for a driver. Once a shipper accepts one of your bids, I can assign it.");
      if (!upcoming.length) r.reply("Find loads", "find loads on my lanes");
      return r.done();
    } else {
      r.say(open.length ? "Which booked load should I assign?" : "Which load? Send the load ID, like AS-7K2P9Q.");
      open.slice(0, 5).forEach((t) => r.reply(`${t.publicId} · ${place(t.pickup)} → ${place(t.dropoff)}`.slice(0, 60), t.publicId));
      r.pending = { kind: "assign_driver", stage: "collect", ask: "publicId", slots, at: stamp(ctx.now) };
      return r.done();
    }
  }
  let row;
  try {
    row = (await loadWithRole(ctx.actor, slots.publicId, ["carrier"])).load;
  } catch (err) {
    return r.say(err instanceof ActionError ? `I can't find ${slots.publicId} among your company's trips.` : errorText(err)).done();
  }
  if (!["booked", "assigned"].includes(row.status)) return r.say(`${row.publicId} is ${statusLabels[row.status].toLowerCase()}. You can assign a driver once a load is booked and before pickup starts.`).done();
  const drivers = members.filter((m) => m.role === "driver");
  const candidates = slots.driver ? matchMember(members, slots.driver) : [];
  if (candidates.length !== 1) {
    const pool = candidates.length > 1 ? candidates : drivers.length ? drivers : members;
    r.say(slots.driver && !candidates.length ? `I couldn't find "${slots.driver}" on your team. Who should take ${row.publicId}?` : `Who should take ${row.publicId}?`);
    pool.slice(0, 6).forEach((m) => r.reply(`${m.name}${busy.has(m.userId) ? " (busy)" : ""}`, m.name));
    r.pending = { kind: "assign_driver", stage: "collect", ask: "driver", slots: { publicId: row.publicId }, at: stamp(ctx.now) };
    return r.done();
  }
  const person = candidates[0]!;
  const trips = busy.get(person.userId)?.filter((p) => p !== row.publicId) ?? [];
  r.card({ eyebrow: `Assign driver · ${row.publicId}`, title: person.name, subtitle: `${place(row.pickup)} → ${place(row.dropoff)}`, lines: [`Pickup ${prettyDate(row.pickup.windowStart)}`, row.driverId ? "Replaces the current driver" : "", trips.length ? `Also on ${trips.join(", ")}` : ""].filter(Boolean) });
  r.say(`Assign ${person.name} to ${row.publicId}? They'll get the trip with addresses and the pickup window, and the shipper will be notified.`);
  r.planned("Plan", assignPlan(person.name, row.publicId));
  r.confirm("Yes, assign");
  r.pending = { kind: "assign_driver", stage: "confirm", slots: { publicId: row.publicId, driver: person.name, driverId: person.userId }, at: stamp(ctx.now) };
  return r.done();
}

const assignPlan = (name: string, id: string) => [`Check ${id} is booked and ready`, `Assign ${name}`, "Notify the driver and the shipper"];

async function executeAssign(ctx: ScriptContext, pending: Extract<PendingAction, { kind: "assign_driver" }>): Promise<ScriptReply> {
  const r = new Reply("assign_driver.submit");
  const { publicId, driverId, driver } = pending.slots;
  if (!publicId || !driverId) return r.say("I lost the assignment details. Try again, like \"assign Maria to AS-7K2P9Q\".").done();
  try {
    r.planned(`Assigning ${driver ?? "the driver"}`, assignPlan(driver ?? "the driver", publicId));
    const { load: row } = await loadWithRole(ctx.actor, publicId, ["carrier"]);
    r.progress(0, "done");
    r.tool("assign_driver", "Assigning the driver");
    await assignDriver(ctx.actor, row.id, driverId);
    r.progress(1, "done").progress(2, "done");
    r.say(`${driver ?? "The driver"} is assigned to ${publicId}. They've been notified.`);
    r.link(`/app/trips/${publicId}`, "Open trip");
    return r.done();
  } catch (err) {
    const failed = r.plan?.items.findIndex((i) => i.status === "pending") ?? 0;
    return r.progress(Math.max(0, failed), "error").say(errorText(err)).done();
  }
}

async function driverTrips(ctx: ScriptContext) {
  const [active, upcoming] = await Promise.all([listTrips(ctx.actor, "active"), listTrips(ctx.actor, "upcoming")]);
  return { active, upcoming };
}

async function nextPickup(ctx: ScriptContext): Promise<ScriptReply> {
  const r = new Reply("next_pickup").tool("list_trips", "Looking up your trips");
  if (!ctx.actor.orgId) return r.say("You're not on a carrier team yet.").done();
  const { active, upcoming } = await driverTrips(ctx);
  const rolling = active.find((t) => t.status === "en_route_to_pickup" || t.status === "in_transit");
  const soonest = [...upcoming].sort((a, b) => (a.pickup.windowStart ?? "9").localeCompare(b.pickup.windowStart ?? "9"))[0];
  const next = rolling ?? soonest ?? active[0];
  if (!next) return r.say("You don't have trips right now. Your dispatcher will assign one, and you'll get a notification.").done();
  const step = nextStepFor(next.status, Boolean(next.driverId));
  r.say(`Next up: **${next.publicId}**, ${place(next.pickup)} → ${place(next.dropoff)}. ${step ?? ""}`.trim());
  r.card({ eyebrow: statusLabels[next.status], title: next.title, subtitle: `${place(next.pickup)} → ${place(next.dropoff)}`, lines: [`Pickup ${prettyDate(next.pickup.windowStart)}${next.pickup.windowEnd ? ` to ${prettyDate(next.pickup.windowEnd)}` : ""}`, next.pickup.address ? `Pickup address: ${next.pickup.address}` : ""].filter(Boolean), href: `/app/trips/${next.publicId}`, hrefLabel: "Open trip" });
  if (next.status === "assigned" || next.status === "booked") r.reply("Start trip", `start trip ${next.publicId}`, "primary");
  return r.done();
}

async function tripUpdate(ctx: ScriptContext, publicId: string | undefined, step: "start" | "picked_up" | "delivered"): Promise<ScriptReply> {
  const r = new Reply(`trip_update.${step}`).tool("list_trips", "Looking up your trips");
  if (!ctx.actor.orgId) return r.say("You're not on a carrier team yet.").done();
  const { active, upcoming } = await driverTrips(ctx);
  const id = publicId ?? ctx.page?.publicId;
  const wanted: LoadStatus[] = step === "start" ? ["assigned", "booked"] : step === "picked_up" ? ["en_route_to_pickup"] : ["in_transit"];
  const pool = [...active, ...upcoming];
  const trip = id ? pool.find((t) => t.publicId === id) : pool.filter((t) => wanted.includes(t.status)).length === 1 ? pool.find((t) => wanted.includes(t.status)) : undefined;
  if (!trip) {
    const options = pool.filter((t) => wanted.includes(t.status));
    if (!options.length) return r.say(id ? `${id} isn't one of your trips.` : step === "start" ? "You don't have a trip ready to start." : "You don't have a trip at that stage right now.").done();
    r.say("Which trip?");
    options.slice(0, 5).forEach((t) => r.reply(`${t.publicId} · ${place(t.pickup)}`, `${step === "start" ? "start trip" : step === "picked_up" ? "picked up" : "delivered"} ${t.publicId}`));
    return r.done();
  }
  if (step !== "start") {
    if (!wanted.includes(trip.status)) return r.say(`${trip.publicId} is ${statusLabels[trip.status].toLowerCase()}. ${nextStepFor(trip.status, true) ?? ""}`.trim()).link(`/app/trips/${trip.publicId}`, "Open trip").done();
    r.say(step === "picked_up" ? `To confirm pickup on ${trip.publicId}, add at least one photo of the shipment on the trip page. That's what moves it to in transit and notifies the shipper.` : `To confirm delivery on ${trip.publicId}, add proof-of-delivery photos, the recipient's name and a signature on the trip page. Payment releases after the shipper confirms or in 72 hours.`);
    r.link(`/app/trips/${trip.publicId}`, step === "picked_up" ? "Confirm pickup with photos" : "Confirm delivery");
    return r.done();
  }
  if (!wanted.includes(trip.status)) return r.say(`${trip.publicId} is ${statusLabels[trip.status].toLowerCase()}, so it can't be started. ${nextStepFor(trip.status, true) ?? ""}`.trim()).done();
  r.say(`Start ${trip.publicId} and head to pickup in ${place(trip.pickup)}? The shipper will be notified and can follow your location while the trip page is open.`);
  r.planned("Plan", ["Start the trip", "Notify the shipper", "Turn on live location on the trip page"]);
  r.confirm("Yes, start trip");
  r.pending = { kind: "trip_start", stage: "confirm", slots: { publicId: trip.publicId }, at: stamp(ctx.now) };
  return r.done();
}

async function executeTripStart(ctx: ScriptContext, pending: Extract<PendingAction, { kind: "trip_start" }>): Promise<ScriptReply> {
  const r = new Reply("trip_update.start.submit");
  r.planned(`Starting ${pending.slots.publicId}`, ["Start the trip", "Notify the shipper", "Turn on live location on the trip page"]);
  try {
    const { load: row } = await loadWithRole(ctx.actor, pending.slots.publicId, ["driver", "carrier"]);
    r.tool("start_trip", "Starting the trip");
    await startTrip(ctx.actor, row.id);
    r.progress(0, "done").progress(1, "done").progress(2, "done");
    r.say(`${row.publicId} is started. Keep the trip page open so the shipper can follow your location. Don't use your phone while driving.`);
    r.link(`/app/trips/${row.publicId}`, "Open trip");
    return r.done();
  } catch (err) {
    return r.progress(0, "error").say(errorText(err)).done();
  }
}

async function shareLocation(ctx: ScriptContext): Promise<ScriptReply> {
  const r = new Reply("share_location");
  r.say("Location sharing turns on while a trip is started and the trip page is open. Allow location access when your browser asks. The shipper sees your position until you confirm delivery, and it stops after that. Keep the screen on, or add the app to your home screen for steadier updates.");
  if (ctx.actor.orgId) {
    const active = await listTrips(ctx.actor, "active").catch(() => []);
    const trip = active.find((t) => ["en_route_to_pickup", "in_transit"].includes(t.status));
    if (trip) r.link(`/app/trips/${trip.publicId}`, `Open ${trip.publicId}`);
  }
  return r.done();
}

function tour(ctx: ScriptContext): ScriptReply {
  const id = welcomeTourFor(ctx.role);
  const r = new Reply("tour");
  r.say(pick(["Sure. Start the tour and I'll point out each part of the dashboard as we go.", "Happy to. The tour takes about a minute and shows where everything lives.", "Let's do it. Hit the button and I'll walk you through the main screens."]));
  r.actions.push({ type: "start_tour", tourId: id, label: `Show me: ${tourMeta[id].title}` });
  return r.done();
}

function moveEstimate(ctx: ScriptContext, bedrooms: number | undefined, miles: number | undefined): ScriptReply {
  const r = new Reply("move_estimate");
  if (!bedrooms || !miles) {
    r.say(`I can give you real prices from verified movers. Tell me ${!bedrooms && !miles ? "how many bedrooms and the route" : !bedrooms ? "how many bedrooms" : "where from and where to"}, like "move 2 bedrooms from 10001 to 33101 on Dec 12".`);
    if (ctx.role === "shipper") r.reply("Plan a move", "I want to move", "primary");
    return r.done();
  }
  const e = estimateMove({ cubicFeet: cubicFeetForHome(String(Math.min(bedrooms, 8)) as never), miles, packing: "none" as never, storageMonths: 0, unpacking: false });
  const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
  r.tool("estimate_price", "Estimating a price");
  r.say(`A ${bedrooms}-bedroom move of about ${miles.toLocaleString("en-US")} miles usually runs **${usd(e.total.low)} to ${usd(e.total.high)}** including the service fee, for roughly ${e.cubicFeet.toLocaleString("en-US")} ft³. Packing and storage add to that. For exact prices, give me the ZIP codes and date and I'll pull instant quotes from verified movers.`);
  if (ctx.role === "shipper") r.reply("Get exact prices", "I want to move", "primary");
  return r.done();
}

function faq(query: string, role: ViewerRole): ScriptReply | null {
  const hits = searchFaq(query, role);
  if (!hits.length) return null;
  const r = new Reply("faq").tool("search_help", "Checking the help center");
  r.say(hits[0]!.answer);
  return r.done();
}

function mergeSlots<T extends Record<string, unknown>>(base: T, updates: Record<string, unknown>): T {
  return { ...base, ...Object.fromEntries(Object.entries(updates).filter(([, v]) => v !== undefined)) } as T;
}

function applyAnswer(pending: PendingAction, raw: string, now: Date): PendingAction | null {
  if (pending.kind !== "create_move" && pending.kind !== "place_bid" && pending.kind !== "assign_driver") return null;
  const updates: Record<string, unknown> = slotUpdates(pending.kind, raw, now);
  const text = raw.trim();
  if (pending.kind === "create_move") {
    const bare = updates.bareZip as string | undefined;
    delete updates.bareZip;
    if (bare && !updates.from && !updates.to) {
      if (pending.ask === "to" || (pending.slots.from && !pending.slots.to)) updates.to = bare;
      else updates.from = bare;
    }
    if ((pending.ask === "from" || pending.ask === "to") && !updates.from && !updates.to && text.length <= 60 && /^[a-z0-9 .,'-]+$/i.test(text) && !Object.keys(updates).length) {
      const route = extractRoute(text);
      updates[pending.ask] = route[pending.ask] ?? text.replace(/^(to|from)\s+/i, "");
    }
  }
  if (pending.kind === "place_bid" && pending.ask === "publicId" && !updates.publicId) return null;
  if (pending.kind === "assign_driver" && pending.ask === "driver" && !updates.driver && text.length <= 60 && /^[a-z][a-z .'-]*$/i.test(text)) updates.driver = text;
  if (!Object.keys(updates).length) return null;
  const slots = mergeSlots(pending.slots as Record<string, unknown>, updates);
  if (pending.kind === "assign_driver" && updates.driver) delete slots.driverId;
  return { ...pending, slots, stage: "collect", at: stamp(now) } as PendingAction;
}

async function prepareFor(ctx: ScriptContext, pending: PendingAction): Promise<ScriptReply> {
  switch (pending.kind) {
    case "create_move":
      return prepareMove(ctx, { ...pending.slots });
    case "place_bid":
      return prepareBid(ctx, { ...pending.slots });
    case "assign_driver":
      return prepareAssign(ctx, { ...pending.slots });
    case "accept_bid":
      return prepareAccept(ctx, pending.slots.publicId, {});
    case "trip_start":
      return tripUpdate(ctx, pending.slots.publicId, "start");
  }
}

async function execute(ctx: ScriptContext, pending: PendingAction): Promise<ScriptReply> {
  switch (pending.kind) {
    case "create_move":
      return executeMove(ctx, pending, pending.choice ?? null);
    case "place_bid":
      return executeBid(ctx, pending);
    case "assign_driver":
      return executeAssign(ctx, pending);
    case "accept_bid":
      return executeAccept(ctx, pending);
    case "trip_start":
      return executeTripStart(ctx, pending);
  }
}

const sameFlow: Partial<Record<Intent["kind"], PendingAction["kind"]>> = { create_move: "create_move", place_bid: "place_bid", assign_driver: "assign_driver" };

export async function runScript(ctx: ScriptContext, raw: string, prior: PendingAction | null): Promise<ScriptReply | null> {
  const pending = isFresh(prior, ctx.now) ? prior : null;
  const intent = parseIntent(raw, ctx.role, ctx.now);

  if (pending) {
    if (intent?.kind === "cancel") return new Reply("cancel").say("Okay, I cancelled that. Nothing was changed.").done();
    if (intent?.kind === "confirm") {
      if (pending.stage === "confirm") return execute(ctx, pending);
      return prepareFor(ctx, pending);
    }
    if (intent?.kind === "edit") {
      const r = new Reply("edit");
      r.say(
        pending.kind === "create_move"
          ? "What should I change? For example \"3 bedrooms\", \"Dec 14\" or \"from 10002\"."
          : pending.kind === "place_bid"
            ? "What should I change? For example \"$1,350\" or \"pickup Dec 3, delivery Dec 6\"."
            : pending.kind === "assign_driver"
              ? "Who should take it instead? Send a name."
              : "Tell me what you want instead.",
      );
      r.pending = { ...pending, stage: "collect", at: stamp(ctx.now) };
      return r.done();
    }
    if (pending.kind === "create_move" && pending.stage === "confirm") {
      const lower = raw.toLowerCase().trim();
      const book = lower.match(/\bbook\b(?:\s+(?:quote|mover|option|#|number))?\s*#?\s*(\d)\b/);
      if (book) return confirmBook(ctx, pending, Number(book[1]) - 1);
      if (/^(yes,?\s*)?(post|publish)( it| the move| my move)?( for bids)?( instead)?[.! ]*$/.test(lower)) return executeMove(ctx, { ...pending, choice: undefined }, null);
    }
    if (intent && sameFlow[intent.kind] === pending.kind && "slots" in intent) {
      return prepareFor(ctx, { ...pending, slots: mergeSlots(pending.slots as Record<string, unknown>, intent.slots as Record<string, unknown>) } as PendingAction);
    }
    const isOtherIntent = intent && !["greet", "faq"].includes(intent.kind) && sameFlow[intent.kind] !== pending.kind;
    if (!isOtherIntent) {
      const answered = applyAnswer(pending, raw, ctx.now);
      if (answered) return prepareFor(ctx, answered);
    }
  }

  const handled = intent ? await handleIntent(ctx, intent) : null;
  if (handled) return handled;
  const canned = cannedReply(raw, ctx.role, firstName(ctx.actor));
  if (!canned) return null;
  const r = new Reply(`canned.${canned.topic}`).say(canned.text);
  canned.replies.forEach((x) => r.reply(x.label, x.text));
  canned.links.forEach((x) => r.link(x.href, x.label));
  r.pending = pending;
  return r.done();
}

const greetings = [
  "Hi {name}! What can I help you with today?",
  "Hey {name}, good to see you. What do you need?",
  "Hello {name}! I can check your loads, bids or trips, or set something up. Where should we start?",
  "Hi there, {name}. Tell me what you'd like to get done.",
];

async function handleIntent(ctx: ScriptContext, intent: Intent): Promise<ScriptReply | null> {
  switch (intent.kind) {
    case "confirm":
      return new Reply("confirm.none").say("There's nothing waiting for your confirmation right now. What would you like to do?").reply("Show commands", "help").done();
    case "cancel":
      return new Reply("cancel.none").say("Okay. Nothing was changed.").done();
    case "edit":
      return new Reply("edit.none").say("There's nothing to edit right now. Tell me what you'd like to do.").reply("Show commands", "help").done();
    case "greet":
      return new Reply("greet").say(pick(greetings).replace("{name}", firstName(ctx.actor))).reply("Show commands", "help").done();
    case "help":
      return helpFor(ctx.role);
    case "faq":
      return faq(intent.query, ctx.role);
    case "create_move":
      return prepareMove(ctx, { ...intent.slots });
    case "draft_load":
      return draftLoad(ctx, intent);
    case "find_carriers":
      return findCarriers(ctx, intent.publicId);
    case "show_bids":
      return showBids(ctx, intent.publicId);
    case "load_status":
      return loadStatus(ctx, intent.publicId);
    case "my_loads":
      return myLoads(ctx);
    case "accept_bid":
      return prepareAccept(ctx, intent.publicId, intent.pick);
    case "find_loads":
      return findLoads(ctx, intent);
    case "place_bid":
      return prepareBid(ctx, { ...intent.slots });
    case "list_bids":
      return listBids(ctx, intent.filter);
    case "assign_driver":
      return prepareAssign(ctx, { ...intent.slots });
    case "find_driver":
      return findDriver(ctx);
    case "next_pickup":
      return nextPickup(ctx);
    case "trip_update":
      return tripUpdate(ctx, intent.publicId, intent.step);
    case "share_location":
      return shareLocation(ctx);
    case "tour":
      return tour(ctx);
    case "move_estimate":
      return moveEstimate(ctx, intent.bedrooms, intent.miles);
  }
}
