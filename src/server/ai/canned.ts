import type { ViewerRole } from "@/server/viewer/viewer";
import { normalize } from "./intents";

export type Rng = () => number;

export type CannedReply = { topic: string; text: string; replies: Array<{ label: string; text: string }>; links: Array<{ href: string; label: string }> };

export function pick<T>(items: readonly T[], rng: Rng = Math.random): T {
  return items[Math.min(items.length - 1, Math.floor(rng() * items.length))]!;
}

const fill = (template: string, name: string) => template.replace(/\{name\}/g, name);

const isStaff = (role: ViewerRole) => role === "owner" || role === "dispatcher";

export function suggestionsFor(role: ViewerRole): Array<{ label: string; text: string }> {
  if (role === "shipper") return [{ label: "Plan a move", text: "I want to move" }, { label: "My loads", text: "show my loads" }, { label: "Show bids", text: "show my bids" }];
  if (isStaff(role)) return [{ label: "Find loads", text: "find loads on my lanes" }, { label: "My bids", text: "show my bids" }, { label: "Available drivers", text: "available drivers" }];
  return [{ label: "Next pickup", text: "what's my next pickup" }, { label: "Start trip", text: "start trip" }, { label: "Location help", text: "how does location sharing work" }];
}

type Topic = { topic: string; match: RegExp; variants: Record<"any" | ViewerRole, string[]> | { any: string[] }; withSuggestions?: boolean; links?: Array<{ href: string; label: string }> };

const topics: Topic[] = [
  {
    topic: "how_are_you",
    match: /\b(how are you|how are u|hows it going|how is it going|how you doing|hows your day|whats up|sup|wassup)\b/,
    variants: {
      any: [
        "Doing well, thanks for asking, {name}. What can I take care of for you?",
        "All good on my side and ready to help. What are we working on today?",
        "Great, thanks! I can check loads, bids and trips for you in a second. What do you need?",
        "I'm good, {name}. Tell me what you'd like to get done and I'll handle it.",
      ],
    },
    withSuggestions: true,
  },
  {
    topic: "who_are_you",
    match: /\b(who are you|what are you|are you (a )?(bot|robot|human|real|ai|person)|is this (a )?(bot|human|real person)|your name)\b/,
    variants: {
      any: [
        "I'm the AllShip AI assistant. I can look up your loads, bids and trips, and I can set things up for you. I always ask before changing anything.",
        "I'm AllShip's built-in assistant, an AI, not a person. I work with your real account data and confirm with you before any change.",
        "I'm an AI assistant inside AllShip. Ask me about your shipments, bids or trips, or tell me what you want to do. If you'd rather talk to a person, our support team is a message away.",
      ],
    },
    withSuggestions: true,
  },
  {
    topic: "thanks",
    match: /^(thanks|thank you|thx|ty|thanks a lot|thank u|appreciate it|much appreciated|great thanks|perfect thanks)[.! ]*$/,
    variants: {
      any: ["You're welcome, {name}! Anything else?", "Happy to help. Let me know if you need anything else.", "Anytime! I'm here if something else comes up.", "Glad I could help. Ping me whenever you need me."],
    },
  },
  {
    topic: "bye",
    match: /^(bye|goodbye|see you|see ya|later|cya|good night|have a good (day|one)|thats all|that is all|nothing else)[.! ]*$/,
    variants: { any: ["Take care, {name}! I'll be here when you need me.", "Talk soon. Your notifications will keep you posted in the meantime.", "Have a good one! Come back anytime."] },
  },
  {
    topic: "ack",
    match: /^(ok|okay|k|cool|nice|great|awesome|got it|alright|good|perfect|sounds good|understood|i see)[.! ]*$/,
    variants: { any: ["Great. Anything else I can do?", "Got it. Let me know what's next.", "Perfect. I'm here if you need anything else."] },
  },
  {
    topic: "human",
    match: /\b(talk to (a )?(human|person|agent|someone|support)|real person|customer (service|support)|contact support|call (you|support)|phone number|speak to someone|live agent|support team)\b/,
    variants: {
      any: [
        "You can reach our support team at support@allship.ai or through the contact page. Tell them your load ID and they'll pick it up from there.",
        "Our team is happy to help directly. Email support@allship.ai or use the contact page, and include your load ID if it's about a shipment.",
        "Sure. Contact support at support@allship.ai or from the contact page. In the meantime, I can look up the details of your load if that helps.",
      ],
    },
    links: [{ href: "/app/messages", label: "Open messages" }],
  },
  {
    topic: "frustrated",
    match: /\b(not working|doesnt work|broken|useless|stupid|this sucks|annoying|frustrat|terrible|awful|angry|wtf|scam|ridiculous|bad service|no one answers|nobody answers)\b/,
    variants: {
      any: [
        "I'm sorry this has been frustrating, {name}. Tell me what went wrong, with the load ID if you have it, and I'll look into it right away. You can also reach support at support@allship.ai.",
        "Sorry about that. Let's fix it. What were you trying to do? If it's about a specific load, send me the ID and I'll check its status.",
        "That's not the experience we want for you. Give me a bit more detail and I'll sort out what I can, or our support team at support@allship.ai can step in.",
      ],
    },
    withSuggestions: true,
  },
  {
    topic: "joke",
    match: /\b(tell me a joke|joke|make me laugh|something funny)\b/,
    variants: {
      any: [
        "Why did the pallet break up with the forklift? It felt like it was always being picked up and put down. Now, what can I move for you?",
        "I'd tell you a trucking joke, but I'm still waiting for it to be delivered. Anything I can help with in the meantime?",
        "What do you call a moving truck that tells stories? A tale-gate. Okay, back to work: what do you need?",
      ],
    },
  },
  {
    topic: "price_general",
    match: /\b(how much (does|do|will|would)?\s*(it|a move|moving|shipping|a car|transport)?\s*cost|how much is it|price for|pricing|cost to (move|ship)|quote for|estimate)\b/,
    variants: {
      shipper: [
        "Prices depend on distance, size and dates. Tell me the route and size, like \"move 2 bedrooms from 10001 to 33101 on Dec 12\", and I'll pull instant prices from verified movers.",
        "I can get you real numbers. Send me where from, where to, how many bedrooms and the date, and I'll show instant quotes from verified movers.",
        "Easiest way: tell me the route and what's moving. For a home move, something like \"3 bedrooms from Austin, TX to Denver, CO next Friday\" works.",
      ],
      owner: ["Shippers pay your bid plus the 10% service fee, and you keep 100% of your bid. Want me to find open loads so you can price them?", "You set your price when you bid. I can find loads on your lanes and draft a bid for you."],
      dispatcher: ["Shippers pay your bid plus the 10% service fee, and your company keeps 100% of the bid. Want me to find open loads?", "You set the price when you bid. Ask me to find loads and I'll help you price them."],
      driver: ["Pricing is handled by your dispatcher. I can show your next pickup or help with the trip steps."],
      any: [],
    },
  },
  {
    topic: "how_long",
    match: /\b(how long (does|will|would) (it|delivery|shipping|the move|transit) take|transit time|delivery time|how many days)\b/,
    variants: {
      any: [
        "It depends on the distance: local moves are usually same day, and cross-country shipments typically take 5 to 14 days. Each bid shows the carrier's pickup and delivery dates so you can compare.",
        "Roughly: under 500 miles is 1 to 4 days, coast to coast is about 7 to 14. The exact dates are in each carrier's bid.",
      ],
    },
  },
];

const roleVariants = (topic: Topic, role: ViewerRole) => {
  const v = topic.variants as Partial<Record<"any" | ViewerRole, string[]>>;
  const own = v[role];
  return own && own.length ? own : (v.any ?? []);
};

export function cannedReply(raw: string, role: ViewerRole, name: string, rng: Rng = Math.random): CannedReply | null {
  const t = normalize(raw);
  for (const topic of topics) {
    if (!topic.match.test(t)) continue;
    const variants = roleVariants(topic, role);
    if (!variants.length) continue;
    return { topic: topic.topic, text: fill(pick(variants, rng), name), replies: topic.withSuggestions ? suggestionsFor(role) : [], links: topic.links ?? [] };
  }
  return null;
}

const fallbackOpeners = [
  "I want to get this right for you, {name}.",
  "Let me point you in the right direction.",
  "I'm not sure I caught that exactly.",
  "Good question. Here's how I can help with it.",
  "Here's what I can do for you right now.",
];

const fallbackBodies: Record<"shipper" | "staff" | "driver", string[]> = {
  shipper: [
    "I can plan a move with instant prices, show and compare your bids, check where your load is, or answer questions about fees and payments. Try one of these:",
    "Tell me the route and size to get prices, or ask about a load by its ID, like AS-7K2P9Q. Here are a few quick starts:",
    "You can ask things like \"where is my load?\", \"show bids\" or \"move 2 bedrooms from 10001 to 33101 on Dec 12\".",
  ],
  staff: [
    "I can find open loads on your lanes, place bids, list your bids and assign drivers. Try one of these:",
    "Ask me things like \"find loads from TX to CA\", \"bid $1,200 on AS-7K2P9Q\" or \"available drivers\".",
    "Tell me a lane or a load ID and I'll take it from there. A few quick starts:",
  ],
  driver: [
    "I can show your next pickup, start your trip, and walk you through pickup and delivery photos. Try one of these:",
    "Ask me \"what's my next pickup?\" or \"start trip\" and I'll handle it. Quick starts:",
  ],
};

export function fallbackReply(role: ViewerRole, name: string, rng: Rng = Math.random): CannedReply {
  const group = role === "shipper" ? "shipper" : role === "driver" ? "driver" : "staff";
  return { topic: "fallback", text: `${fill(pick(fallbackOpeners, rng), name)} ${pick(fallbackBodies[group], rng)}`, replies: suggestionsFor(role), links: [] };
}

const hiccups = [
  "Sorry, I lost my train of thought for a second.",
  "One part of my answer didn't come through.",
  "I hit a small snag finishing that answer.",
];

export function hiccupNote(rng: Rng = Math.random) {
  return `${pick(hiccups, rng)} If something looks incomplete, ask again or try one of the buttons below.`;
}
