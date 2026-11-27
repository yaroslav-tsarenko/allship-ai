import { US_STATES } from "@/features/loads/states";
import type { LoadCategory } from "@/server/db/schema/enums";
import type { ViewerRole } from "@/server/viewer/viewer";

export type MoveType = "house" | "apartment" | "condo" | "townhouse" | "other";

export type MoveSlots = { from?: string; to?: string; date?: string; bedrooms?: number; moveType?: MoveType };
export type BidSlots = { publicId?: string; amount?: number; pickupDate?: string; deliveryDate?: string };
export type AssignSlots = { publicId?: string; driver?: string };
export type BidPick = { carrier?: string; rank?: number; cheapest?: boolean };
export type TripStep = "start" | "picked_up" | "delivered";

export type Intent =
  | { kind: "confirm" }
  | { kind: "cancel" }
  | { kind: "edit" }
  | { kind: "greet" }
  | { kind: "help" }
  | { kind: "faq"; query: string }
  | { kind: "create_move"; slots: MoveSlots }
  | { kind: "draft_load"; category: LoadCategory; from?: string; to?: string; date?: string; weightLb?: number }
  | { kind: "find_carriers"; publicId?: string }
  | { kind: "show_bids"; publicId?: string }
  | { kind: "load_status"; publicId?: string }
  | { kind: "my_loads" }
  | { kind: "accept_bid"; publicId?: string; pick: BidPick }
  | { kind: "find_loads"; fromState?: string; toState?: string; categories: LoadCategory[]; myLanes: boolean }
  | { kind: "place_bid"; slots: BidSlots }
  | { kind: "list_bids"; filter: "active" | "won" | "closed" }
  | { kind: "assign_driver"; slots: AssignSlots }
  | { kind: "find_driver" }
  | { kind: "next_pickup" }
  | { kind: "trip_update"; publicId?: string; step: TripStep }
  | { kind: "share_location" }
  | { kind: "tour" }
  | { kind: "move_estimate"; bedrooms?: number; miles?: number };

export type IntentKind = Intent["kind"];

const vocabulary = [
  "move", "moving", "relocate", "relocating", "bedroom", "bedrooms", "apartment", "house", "condo", "townhouse", "studio",
  "bids", "offers", "quotes", "status", "accept", "assign", "driver", "drivers", "loads", "load", "pickup", "pick", "picked",
  "delivered", "deliver", "delivery", "find", "show", "search", "available", "carriers", "carrier", "movers", "mover", "help",
  "location", "share", "sharing", "trip", "start", "tomorrow", "today", "where", "cheapest", "lowest", "best", "shipment",
  "january", "february", "march", "april", "june", "july", "august", "september", "october", "november", "december",
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "next", "freight", "pallet", "pallets",
  "vehicle", "motorcycle", "tracking", "track", "confirm", "cancel", "open", "board", "lanes", "lane", "commands", "assistant",
];
const commonWords = ["mind", "never", "kind", "want", "need", "have", "will", "when", "what", "that", "this", "with", "from", "into", "then", "them", "they", "your", "mine", "same", "more", "some", "done", "gone", "here", "there", "near", "over", "just", "like", "time", "know", "much", "many", "only", "also", "back", "both", "each", "even", "good", "make", "made", "most", "must", "very", "well", "were", "would", "could", "should", "about", "after", "again", "before", "being", "every", "first", "great", "into", "last", "long", "look", "need", "please", "sent", "send", "ship", "shipping", "price", "cost", "miles", "week", "days", "offer", "quote", "home", "trips", "jobs", "work", "work", "ready", "free", "idle", "lost", "won", "wheres", "whats", "going", "headed", "dollars", "anyone", "someone", "change", "edit", "nope", "yeah", "okay", "thanks", "hello", "morning", "evening", "afternoon", "maria", "john", "carlos"];
const vocabSet = new Set([...vocabulary, ...commonWords]);

function distance(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, prev);
      prev = tmp;
    }
  }
  return row[b.length]!;
}

function fixWord(word: string) {
  if (word.length < 4 || vocabSet.has(word) || /\d/.test(word)) return word;
  const limit = word.length >= 7 ? 2 : 1;
  let best: string | null = null;
  let bestScore = limit + 1;
  for (const v of vocabulary) {
    const d = distance(word, v);
    if (d < bestScore) {
      best = v;
      bestScore = d;
    }
  }
  return best ?? word;
}

export function normalize(text: string) {
  return text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[a-z]+/g, (w) => fixWord(w))
    .replace(/\s+/g, " ")
    .trim();
}

const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const monthAbbr = months.map((m) => m.slice(0, 3));
const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const numberWords: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, a: 1, single: 1 };

const iso = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
const utcDay = (now: Date) => new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

function validDate(y: number, m: number, d: number) {
  const date = new Date(Date.UTC(y, m, d));
  return date.getUTCMonth() === m && date.getUTCDate() === d ? date : null;
}

function futureDate(today: Date, m: number, d: number, year?: number) {
  if (year) return validDate(year, m, d);
  const thisYear = validDate(today.getUTCFullYear(), m, d);
  if (thisYear && thisYear >= today) return thisYear;
  return validDate(today.getUTCFullYear() + 1, m, d);
}

export function extractDates(text: string, now = new Date()): string[] {
  const t = normalize(text);
  const today = utcDay(now);
  const found: Array<{ at: number; date: Date }> = [];
  const push = (at: number, date: Date | null) => {
    if (date) found.push({ at, date });
  };
  for (const m of t.matchAll(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g)) push(m.index, validDate(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  for (const m of t.matchAll(/(?<![\d-])(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g)) {
    const year = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : undefined;
    push(m.index, futureDate(today, Number(m[1]) - 1, Number(m[2]), year));
  }
  const monthRe = new RegExp(`\\b(${months.join("|")}|${monthAbbr.join("|")})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, "g");
  for (const m of t.matchAll(monthRe)) push(m.index, futureDate(today, monthAbbr.indexOf(m[1]!.slice(0, 3)), Number(m[2]), m[3] ? Number(m[3]) : undefined));
  const dayFirstRe = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${months.join("|")}|${monthAbbr.join("|")})\\b(?:,?\\s+(\\d{4}))?`, "g");
  for (const m of t.matchAll(dayFirstRe)) push(m.index, futureDate(today, monthAbbr.indexOf(m[2]!.slice(0, 3)), Number(m[1]), m[3] ? Number(m[3]) : undefined));
  for (const m of t.matchAll(/\b(today|tonight|tomorrow|day after tomorrow)\b/g)) push(m.index, addDays(today, m[1] === "tomorrow" ? 1 : m[1] === "day after tomorrow" ? 2 : 0));
  for (const m of t.matchAll(/\bin (\d{1,2}|a|one|two|three|four|five|six) (day|days|week|weeks)\b/g)) {
    const n = /^\d+$/.test(m[1]!) ? Number(m[1]) : (numberWords[m[1]!] ?? 1);
    push(m.index, addDays(today, n * (m[2]!.startsWith("week") ? 7 : 1)));
  }
  for (const m of t.matchAll(new RegExp(`\\b(next|this|on)?\\s*(${weekdays.join("|")})\\b`, "g"))) {
    const target = weekdays.indexOf(m[2]!);
    let delta = (target - today.getUTCDay() + 7) % 7;
    if (delta === 0) delta = 7;
    push(m.index, addDays(today, delta));
  }
  if (/\bnext week\b/.test(t)) push(t.indexOf("next week"), addDays(today, 7));
  const seen = new Set<string>();
  return found
    .sort((a, b) => a.at - b.at)
    .map((f) => iso(f.date))
    .filter((d) => (seen.has(d) ? false : (seen.add(d), true)));
}

export function extractDate(text: string, now = new Date()) {
  return extractDates(text, now)[0];
}

export function extractPublicId(text: string) {
  for (const m of text.toUpperCase().matchAll(/\bAS(-|\s)?([A-Z0-9]{4,10})\b/g)) {
    if (m[1] === "-" || /\d/.test(m[2]!)) return `AS-${m[2]}`;
  }
  return undefined;
}

export function extractBedrooms(text: string) {
  const t = normalize(text);
  if (/\bstudio\b/.test(t)) return 1;
  const m = t.match(/\b(\d{1,2}|one|two|three|four|five|six|seven|eight|single)[\s-]*(?:bedroom|bedrooms|bed|beds|br|bdr|bdrm|bdrms|room|rooms)\b/);
  if (!m) return undefined;
  const n = /^\d+$/.test(m[1]!) ? Number(m[1]) : numberWords[m[1]!];
  return n && n >= 1 ? Math.min(n, 8) : undefined;
}

export function extractMoveType(text: string): MoveType | undefined {
  const t = normalize(text);
  if (/\b(apartment|apt|flat|studio|dorm)\b/.test(t)) return "apartment";
  if (/\bcondo\b/.test(t)) return "condo";
  if (/\btownhouse|townhome\b/.test(t)) return "townhouse";
  if (/\b(house|home)\b/.test(t)) return "house";
  return undefined;
}

export function extractWeightLb(text: string) {
  const t = text.toLowerCase().replace(/,(?=\d{3})/g, "");
  const lb = t.match(/\b(\d{2,6}(?:\.\d+)?)\s*(?:lbs?|pounds?)\b/);
  if (lb) return Math.round(Number(lb[1]));
  const ton = t.match(/\b(\d{1,3}(?:\.\d+)?)\s*(?:tons?|t)\b/);
  if (ton) return Math.round(Number(ton[1]) * 2000);
  return undefined;
}

export function extractAmount(text: string) {
  const t = text.toLowerCase().replace(/,(?=\d{3})/g, "");
  const dollar = t.match(/\$\s?(\d{1,7}(?:\.\d{1,2})?)\s*(k)?\b/);
  if (dollar) return Number(dollar[1]) * (dollar[2] ? 1000 : 1);
  const word = t.match(/\b(\d{2,7}(?:\.\d{1,2})?)\s*(k\b|dollars?|usd|bucks)/);
  if (word) return Number(word[1]) * (word[2]!.startsWith("k") ? 1000 : 1);
  const verb = t.match(/\b(?:bid|offer|quote|for|at|price)\s+(\d{2,7}(?:\.\d{1,2})?)\b(?!\s*(?:lbs?|pounds?|miles?|mi|bedrooms?|br|days?))/);
  if (verb) return Number(verb[1]);
  return undefined;
}

const stateByName = new Map<string, string>(US_STATES.map(([code, name]) => [name.toLowerCase(), code]));
const stateCodeSet = new Set<string>(US_STATES.map(([code]) => code));

export function stateOf(token: string) {
  const t = token.trim().toLowerCase();
  if (stateByName.has(t)) return stateByName.get(t);
  const up = t.toUpperCase();
  return stateCodeSet.has(up) && t.length === 2 ? up : undefined;
}

const stopWords = "on|by|in|next|this|around|before|after|for|with|at|starting|leaving|please|asap|tomorrow|today|and|i|we|it|its|my";
const placeChars = "[a-z0-9][a-z0-9 .,'-]*?";

export function extractRoute(text: string): { from?: string; to?: string } {
  const t = text.replace(/\s+/g, " ").trim();
  const zips = [...t.matchAll(/\b\d{5}\b/g)].map((m) => m[0]);
  const arrow = t.match(/\b(\d{5})\s*(?:→|->|–|—|to|-)\s*(\d{5})\b/i);
  if (arrow) return { from: arrow[1], to: arrow[2] };
  const fromTo = t.match(new RegExp(`\\bfrom\\s+(${placeChars})\\s+(?:to|→|->|into)\\s+(${placeChars})\\s*(?=[.!?;]|\\s(?:${stopWords})\\b|\\s\\d{1,2}(?:\\/|\\s)|$)`, "i"));
  if (fromTo) return { from: cleanPlace(fromTo[1]!), to: cleanPlace(fromTo[2]!) };
  const toFrom = t.match(new RegExp(`\\bto\\s+(${placeChars})\\s+from\\s+(${placeChars})\\s*(?=[.!?;]|\\s(?:${stopWords})\\b|$)`, "i"));
  if (toFrom) return { from: cleanPlace(toFrom[2]!), to: cleanPlace(toFrom[1]!) };
  if (zips.length >= 2) return { from: zips[0], to: zips[1] };
  const onlyFrom = t.match(new RegExp(`\\bfrom\\s+(${placeChars})\\s*(?=[.!?;]|\\s(?:${stopWords})\\b|$)`, "i"));
  const onlyTo = t.match(new RegExp(`\\bto\\s+(?!(?:move|ship|send|get|go|be|have|book|post|know|see|find|do|make|transport|relocate|pay|use|bid|start|pick|deliver|assign|track|check|cancel|change|accept|the (?:load|board))\\b)(${placeChars})\\s*(?=[.!?;]|\\s(?:${stopWords})\\b|$)`, "i"));
  const out: { from?: string; to?: string } = {};
  if (onlyFrom) out.from = cleanPlace(onlyFrom[1]!);
  if (onlyTo && !/^\d{1,2}$/.test(onlyTo[1]!.trim())) out.to = cleanPlace(onlyTo[1]!);
  return out;
}

function cleanPlace(raw: string) {
  const s = raw
    .replace(/[.,;]+$/g, "")
    .replace(/^(the|a)\s+/i, "")
    .trim();
  const zip = s.match(/\b\d{5}\b/);
  if (zip && s.replace(zip[0], "").replace(/[^a-z]/gi, "").length === 0) return zip[0];
  return s.slice(0, 80);
}

export function extractStates(text: string): { fromState?: string; toState?: string } {
  const route = extractRoute(text);
  const pick = (v?: string) => {
    if (!v) return undefined;
    const whole = stateOf(v);
    if (whole) return whole;
    const tail = v.split(/[ ,]+/).at(-1) ?? "";
    return tail.length === 2 ? stateOf(tail) : undefined;
  };
  const out = { fromState: pick(route.from), toState: pick(route.to) };
  if (!out.fromState && !out.toState) {
    const lower = ` ${text.toLowerCase()} `;
    for (const [code, name] of US_STATES) {
      if (lower.includes(` ${name.toLowerCase()} `) || new RegExp(`\\b(?:in|near|around)\\s+${code}\\b`).test(text)) {
        out.fromState = code;
        break;
      }
    }
  }
  return out;
}

const categoryRules: Array<[RegExp, LoadCategory]> = [
  [/\b(motorcycle|motorbike|harley)\b/, "motorcycle"],
  [/\b(sailboat)\b/, "sailboat"],
  [/\b(boat|powerboat|yacht)\b/, "powerboat"],
  [/\b(jet ?ski|watercraft)\b/, "personal_watercraft"],
  [/\b(atv|utv|snowmobile|side by side)\b/, "atv_powersports"],
  [/\b(rv|motorhome|camper|fifth wheel)\b/, "rv"],
  [/\b(trailer)\b/, "trailer"],
  [/\b(semi|box truck|tractor trailer|commercial truck)\b/, "commercial_truck"],
  [/\b(car|cars|suv|sedan|pickup truck|vehicle|tesla|honda|toyota|ford)\b/, "car_or_light_truck"],
  [/\b(pallet|pallets|freight|ltl|ftl|crate|crates|skid|skids)\b/, "freight"],
  [/\b(excavator|tractor|forklift|bulldozer|equipment|machinery)\b/, "heavy_equipment"],
  [/\b(sofa|couch|piano|furniture|fridge|refrigerator|washer|dryer)\b/, "household_items"],
  [/\b(office)\b/, "office_moving"],
];

export function extractCategories(text: string): LoadCategory[] {
  const t = normalize(text);
  const out = new Set<LoadCategory>();
  for (const [re, key] of categoryRules) if (re.test(t)) out.add(key);
  if (/\b(moving|move|moves|household|bedroom|bedrooms)\b/.test(t) && !out.size) {
    out.add("long_distance_moving");
    out.add("local_moving");
  }
  return [...out];
}

const has = (t: string, re: RegExp) => re.test(t);

const confirmRe = /^(y|ya|yes|yeah|yep|yup|sure|ok|okay|confirm|confirmed|do it|go ahead|go for it|please do|sounds good|correct|right|absolutely|create it|post it|place it|assign|yes please|yes,? (?:create|post|place|assign|start|do) it|lets do it|lets go)[.! ]*$/;
const cancelRe = /^(n|no|nope|nah|cancel|stop|never ?mind|forget it|dont|do not|abort|not now|no thanks)[.! ]*$/;

export function parseIntent(raw: string, role: ViewerRole, now = new Date()): Intent | null {
  const t = normalize(raw);
  if (!t) return null;
  if (confirmRe.test(t)) return { kind: "confirm" };
  if (cancelRe.test(t)) return { kind: "cancel" };
  if (/^(edit|change|change it|modify|edit it|let me change)[.! ]*$/.test(t)) return { kind: "edit" };
  if (/^(hi|hello|hey|hey there|hi there|hiya|yo|howdy|good (morning|afternoon|evening))[.!, ]*$/.test(t)) return { kind: "greet" };
  if (has(t, /^(help|\?|menu|commands)$|\bwhat can you do\b|\bwhat (commands|can i ask)\b|\bhow (do i|can i) use (you|the assistant)\b/)) return { kind: "help" };

  const publicId = extractPublicId(raw);
  const staff = role === "owner" || role === "dispatcher";
  if (has(t, /\b(show me around|give me a tour|take a tour|tour|walk me through (the app|the dashboard|it)|getting started|how do i use (this|the app|allship|the dashboard))\b/)) return { kind: "tour" };

  if (role === "shipper") {
    const intent = shipperIntent(raw, t, publicId, now);
    if (intent) return intent;
  }
  if (staff) {
    const intent = carrierIntent(raw, t, publicId, now);
    if (intent) return intent;
  }
  if (role === "driver") {
    const intent = driverIntent(t, publicId);
    if (intent) return intent;
  }
  if (has(t, /\b(fee|fees|escrow|refund|cancellation policy|cancel policy|insurance|insured|verified|verification|fmcsa|usdot|dispute|when (do|will) i get paid|payout|commission|how much does .* cost|is it safe|safety)\b/)) return { kind: "faq", query: raw.slice(0, 200) };
  return null;
}

function shipperIntent(raw: string, t: string, publicId: string | undefined, now: Date): Intent | null {
  if (has(t, /\baccept\b/) && has(t, /\b(bid|bids|offer|offers|quote|cheapest|lowest|best|it|carrier|mover)\b/)) {
    const rank = t.match(/\b(first|second|third|#?\s?([1-5]))\b/);
    const rankN = rank ? (rank[2] ? Number(rank[2]) : ["first", "second", "third"].indexOf(rank[1]!) + 1) : undefined;
    const carrier = raw.match(/\b(?:from|by)\s+([A-Z][\w&.' -]{1,60}?)(?=\s+(?:on|for)\b|[.,!?]|$)/)?.[1]?.trim();
    return { kind: "accept_bid", publicId, pick: { cheapest: has(t, /\b(cheapest|lowest)\b/) || undefined, rank: rankN, carrier } };
  }
  if (has(t, /\b(find|show|rank|recommend|compare|suggest|best|top|which)\b.*\b(carriers?|movers?|companies|company|trucks?)\b|\b(carriers?|movers?)\s+for\b/) && !has(t, /\bbedrooms?\b/)) {
    return { kind: "find_carriers", publicId };
  }
  if (has(t, /\b(bids|offers|quotes|bid)\b/) && has(t, /\b(show|see|list|any|my|got|have|received|view|check|how many|new|what|compare|which|pick|best)\b|^(bids|offers|quotes)\b/)) return { kind: "show_bids", publicId };
  if (has(t, /\b(status|where(?:s|\s+is|\s+are)?|track|tracking|eta|update on|updates? (on|about|for)|progress|happening with|news (on|about))\b/) && (publicId || has(t, /\b(my|the|this|our)\s+(load|loads|shipment|move|moving|delivery|car|order|truck|driver|stuff|things|furniture|items|movers?)\b/))) return { kind: "load_status", publicId };
  if (has(t, /\b(how|hows)\b.*\b(my|the|our)\s+(load|shipment|move|moving|delivery|order|car|stuff|movers?|job)\b.*\b(going|doing|coming|looking)\b|^(any )?(news|updates?)\??$|\bany (news|updates?)\b|\bis (it|my \w+) (there|delivered|on the way|coming)\b|\bwhen (will|does|is)\b.*\b(arrive|arriving|get there|come|be delivered|delivered|show up|pick(ed)? up)\b/) || has(t, /\b(how|hows)\b.*\b(my|our)\s+(loads|shipments|moves|orders)\b.*\b(going|doing|coming|looking)\b/)) return { kind: "load_status", publicId };
  if (has(t, /\b(my|list|show)\s+(active\s+)?(loads|shipments|moves|orders)\b/)) return { kind: "my_loads" };

  const bedrooms = extractBedrooms(raw);
  const route = extractRoute(raw);
  if (has(t, /\b(cost|costs|how much|price|prices|pricing|estimate|ballpark|roughly|quote)\b/) && !(route.from && route.to) && (bedrooms || has(t, /\b(move|moving|movers?)\b/))) {
    const miles = raw.toLowerCase().replace(/,(?=\d{3})/g, "").match(/\b(\d{1,4})\s*(?:miles?|mi)\b/)?.[1];
    return { kind: "move_estimate", bedrooms, miles: miles ? Number(miles) : undefined };
  }
  const moveWords = has(t, /\b(move|moving|relocate|relocating|movers?)\b/);
  const vehicleOrFreight = extractCategories(raw).filter((c) => c !== "long_distance_moving" && c !== "local_moving" && c !== "office_moving");
  if ((moveWords || bedrooms) && !vehicleOrFreight.length && (bedrooms || route.from || route.to || has(t, /\b(apartment|house|home|condo|townhouse|studio)\b|\b(want|need|planning|plan|wanna|would like|help me|book|quote|price)\b/))) {
    const slots: MoveSlots = { ...route, bedrooms, date: extractDate(raw, now), moveType: extractMoveType(raw) };
    return { kind: "create_move", slots: compact(slots) };
  }
  const shipWords = has(t, /\b(ship|send|transport|haul|deliver|post|need|get)\b/);
  if ((shipWords || moveWords) && vehicleOrFreight.length) {
    return { kind: "draft_load", category: vehicleOrFreight[0]!, ...route, date: extractDate(raw, now), weightLb: extractWeightLb(raw) };
  }
  if (publicId && has(t, /^(as-\w+|what about|how is|hows)\b/)) return { kind: "load_status", publicId };
  return null;
}

function carrierIntent(raw: string, t: string, publicId: string | undefined, now: Date): Intent | null {
  if (has(t, /\bassign\b/) || (has(t, /\b(put|give|send)\b/) && has(t, /\b(on|to)\b/) && publicId && !has(t, /\bbid\b/))) {
    const driver = raw.match(/\b(?:as+ign|assing)\s+(?!a\b|the\b|driver\b|someone\b)([A-Za-z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*)?)\s+(?:to|on)\b/i)?.[1] ?? raw.match(/\b(?:to|driver)\s+([A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*)?)\s*$/)?.[1] ?? raw.match(/\b(?:put|give|send)\s+([A-Za-z][A-Za-z.'-]*)\s+(?:on|to)\b/i)?.[1] ?? raw.match(/\b(?:as+ign|assing)\s+(?!a\b|the\b|driver\b|someone\b)([A-Za-z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*)?)\s*[.!]?$/i)?.[1];
    return { kind: "assign_driver", slots: compact({ publicId, driver: driver && !/^(driver|someone|anyone)$/i.test(driver) ? driver : undefined }) };
  }
  if (has(t, /\b(available|free|idle|who can|which)\b.*\bdrivers?\b|\bdrivers?\b.*\b(available|free|idle)\b|^(my )?drivers\??$|\bfind (a |an )?drivers?\b|\blist (my )?drivers\b/)) return { kind: "find_driver" };
  if (publicId && has(t, /\b(good fit|worth it|should we|fit for us|take it|profitable)\b/)) return { kind: "place_bid", slots: { publicId } };
  const amount = extractAmount(raw);
  if (has(t, /\b(bid|offer|quote)\b/) && (publicId || amount) && !has(t, /\b(my|list|show)\s+(bids|offers)\b/)) {
    const dates = extractDates(raw, now);
    return { kind: "place_bid", slots: compact({ publicId, amount, pickupDate: dates[0], deliveryDate: dates[1] }) };
  }
  if (has(t, /\b(my|list|show|active|won|lost|closed|our)\b.*\b(bids|offers)\b|\b(bids|offers)\b.*\b(won|lost|closed|accepted|declined)\b|^bids$/)) {
    const filter = has(t, /\bwon|accepted|winning\b/) ? "won" : has(t, /\b(lost|closed|declined|withdrawn|expired)\b/) ? "closed" : "active";
    return { kind: "list_bids", filter };
  }
  if (has(t, /\b(loads|load board|board|freight|jobs|work|shipments)\b/) && has(t, /\b(find|show|search|open|any|available|new|list|get|look|lanes?|near|from|to|in)\b/)) {
    const { fromState, toState } = extractStates(raw);
    return { kind: "find_loads", fromState, toState, categories: extractCategories(raw.replace(/\bfreight\b/i, "")), myLanes: has(t, /\b(my|our)\s+(lanes?|routes?|area|states?)\b/) };
  }
  return null;
}

function driverIntent(t: string, publicId: string | undefined): Intent | null {
  if (has(t, /\b(picked up|pick up done|loaded|got the (load|shipment)|at (the )?pickup|confirm (a |the )?pickup)\b/) && !has(t, /\b(next|when|where)\b/)) return { kind: "trip_update", publicId, step: "picked_up" };
  if (has(t, /\b(delivered|dropped off|drop off done|unloaded|done delivering|confirm (a |the )?delivery|at delivery|at (the )?drop ?off|proof of delivery|pod)\b/)) return { kind: "trip_update", publicId, step: "delivered" };
  if (has(t, /\b(start|starting|begin|heading|on my way|leaving)\b.*\b(trip|pickup|route)?\b/) && has(t, /\b(start|starting|begin)\s+(the\s+|my\s+)?trip\b|\b(heading|on my way) to pickup\b|\bon my way\b/)) return { kind: "trip_update", publicId, step: "start" };
  if (has(t, /\b(location|gps|share|sharing|tracking)\b/)) return { kind: "share_location" };
  if (has(t, /\b(next|upcoming|todays|today)\b.*\b(pickup|trip|job|load|stop)\b|\bwhere (do i|am i) (go|going|headed)\b|\bmy (trip|trips|pickup|job)\b|\bwhats next\b/)) return { kind: "next_pickup" };
  return null;
}

function compact<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "")) as T;
}

export function slotUpdates(kind: IntentKind, raw: string, now = new Date()): Record<string, unknown> {
  if (kind === "create_move") {
    const route = extractRoute(raw);
    const dates = extractDates(raw, now);
    const bare = raw.trim().match(/^\d{5}$/)?.[0];
    return compact({ ...route, date: dates[0], bedrooms: extractBedrooms(raw) ?? (/^\s*[1-8]\s*$/.test(raw) ? Number(raw.trim()) : undefined), moveType: extractMoveType(raw), bareZip: bare });
  }
  if (kind === "place_bid") {
    const dates = extractDates(raw, now);
    const amount = extractAmount(raw) ?? (/^\s*\$?\d{2,7}(\.\d{1,2})?\s*$/.test(raw) ? Number(raw.replace(/[^\d.]/g, "")) : undefined);
    return compact({ publicId: extractPublicId(raw), amount, pickupDate: dates[0], deliveryDate: dates[1] });
  }
  if (kind === "assign_driver") {
    const publicId = extractPublicId(raw);
    const rest = raw.replace(/\bAS[-\s]?[A-Z0-9]{4,10}\b/i, "").replace(/\b(assign|to|on|driver|please|load)\b/gi, "").trim();
    return compact({ publicId, driver: rest && rest.length <= 60 && /^[A-Za-z][A-Za-z .'-]*$/.test(rest) ? rest : undefined });
  }
  return {};
}
