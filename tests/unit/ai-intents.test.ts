import { describe, expect, it } from "vitest";
import { extractAmount, extractBedrooms, extractDate, extractDates, extractPublicId, extractRoute, extractStates, extractWeightLb, normalize, parseIntent, slotUpdates } from "@/server/ai/intents";

const now = new Date(2026, 10, 27, 10, 0, 0);

describe("normalize", () => {
  it("fixes common typos", () => {
    expect(normalize("Moveing 2 bedrooms")).toBe("moving 2 bedrooms");
    expect(normalize("show bdis")).toBe("show bids");
    expect(normalize("asign driver")).toBe("assign driver");
    expect(normalize("decmber")).toBe("december");
    expect(normalize("delivred")).toBe("delivered");
  });

  it("leaves short and numeric words alone", () => {
    expect(normalize("to 10001 on")).toBe("to 10001 on");
  });
});

describe("dates", () => {
  it("reads month-day forms and rolls into next year when passed", () => {
    expect(extractDate("on Dec 12", now)).toBe("2026-12-12");
    expect(extractDate("December 12th", now)).toBe("2026-12-12");
    expect(extractDate("12 december", now)).toBe("2026-12-12");
    expect(extractDate("jan 5", now)).toBe("2027-01-05");
    expect(extractDate("Nov 1", now)).toBe("2027-11-01");
    expect(extractDate("decmber 3", now)).toBe("2026-12-03");
  });

  it("reads numeric and relative forms", () => {
    expect(extractDate("12/12", now)).toBe("2026-12-12");
    expect(extractDate("2027-02-03", now)).toBe("2027-02-03");
    expect(extractDate("tomorrow", now)).toBe("2026-11-28");
    expect(extractDate("today", now)).toBe("2026-11-27");
    expect(extractDate("in 3 days", now)).toBe("2026-11-30");
    expect(extractDate("in two weeks", now)).toBe("2026-12-11");
    expect(extractDate("next friday", now)).toBe("2026-12-04");
    expect(extractDate("on monday", now)).toBe("2026-11-30");
  });

  it("returns dates in the order written", () => {
    expect(extractDates("pickup Dec 3 delivery Dec 6", now)).toEqual(["2026-12-03", "2026-12-06"]);
  });

  it("rejects impossible dates", () => {
    expect(extractDate("Feb 31", now)).toBeUndefined();
  });
});

describe("slot extractors", () => {
  it("finds load ids", () => {
    expect(extractPublicId("status of AS-7K2P9Q please")).toBe("AS-7K2P9Q");
    expect(extractPublicId("as-7k2p9q")).toBe("AS-7K2P9Q");
    expect(extractPublicId("as soon as possible")).toBeUndefined();
  });

  it("finds bedrooms in many shapes", () => {
    expect(extractBedrooms("2 bedrooms")).toBe(2);
    expect(extractBedrooms("3br apartment")).toBe(3);
    expect(extractBedrooms("two bedroom house")).toBe(2);
    expect(extractBedrooms("4-bed home")).toBe(4);
    expect(extractBedrooms("studio")).toBe(1);
    expect(extractBedrooms("2 bedroms")).toBe(2);
    expect(extractBedrooms("12 bedrooms")).toBe(8);
    expect(extractBedrooms("a car")).toBeUndefined();
  });

  it("finds routes by zip, city and arrow", () => {
    expect(extractRoute("move 2 bedrooms from 10001 to 33101 on Dec 12")).toEqual({ from: "10001", to: "33101" });
    expect(extractRoute("from Austin, TX to Denver, CO next week")).toEqual({ from: "Austin, TX", to: "Denver, CO" });
    expect(extractRoute("10001 -> 33101")).toEqual({ from: "10001", to: "33101" });
    expect(extractRoute("to Miami from Chicago")).toEqual({ from: "Chicago", to: "Miami" });
    expect(extractRoute("moving 10001 33101")).toEqual({ from: "10001", to: "33101" });
    expect(extractRoute("from 10001")).toEqual({ from: "10001" });
  });

  it("finds amounts", () => {
    expect(extractAmount("bid $1,200 on AS-7K2P9Q")).toBe(1200);
    expect(extractAmount("offer 950 dollars")).toBe(950);
    expect(extractAmount("bid 1500 on it")).toBe(1500);
    expect(extractAmount("$2.5k")).toBe(2500);
    expect(extractAmount("bid on AS-7K2P9Q")).toBeUndefined();
  });

  it("finds weights", () => {
    expect(extractWeightLb("4,000 lbs of pallets")).toBe(4000);
    expect(extractWeightLb("2 tons")).toBe(4000);
    expect(extractWeightLb("nothing")).toBeUndefined();
  });

  it("finds states", () => {
    expect(extractStates("find loads from TX to CA")).toEqual({ fromState: "TX", toState: "CA" });
    expect(extractStates("loads from Texas to California")).toEqual({ fromState: "TX", toState: "CA" });
    expect(extractStates("loads from Dallas, TX")).toEqual({ fromState: "TX", toState: undefined });
    expect(extractStates("any loads in Ohio")).toEqual({ fromState: "OH" });
  });
});

describe("parseIntent: everyone", () => {
  it.each(["yes", "Yes!", "yep", "ok", "sure", "go ahead", "confirm", "do it", "yes please"])("confirm: %s", (t) => {
    expect(parseIntent(t, "shipper", now)?.kind).toBe("confirm");
  });
  it.each(["no", "cancel", "nevermind", "never mind", "stop", "forget it"])("cancel: %s", (t) => {
    expect(parseIntent(t, "owner", now)?.kind).toBe("cancel");
  });
  it.each(["help", "what can you do?", "commands", "hlep"])("help: %s", (t) => {
    expect(parseIntent(t, "driver", now)?.kind).toBe("help");
  });
  it("greets", () => {
    expect(parseIntent("hi", "shipper", now)?.kind).toBe("greet");
    expect(parseIntent("hey there", "owner", now)?.kind).toBe("greet");
    expect(parseIntent("thanks!", "owner", now)).toBeNull();
  });
  it("routes policy questions to faq", () => {
    expect(parseIntent("what are your fees?", "shipper", now)?.kind).toBe("faq");
    expect(parseIntent("how does escrow work", "owner", now)?.kind).toBe("faq");
  });
  it("returns null for open questions", () => {
    expect(parseIntent("write me a poem about trucks", "shipper", now)).toBeNull();
    expect(parseIntent("should I pick an enclosed trailer for a vintage Porsche?", "shipper", now)).toBeNull();
  });
});

describe("parseIntent: shipper", () => {
  it.each([
    ["move 2 bedrooms from 10001 to 33101 on Dec 12", { from: "10001", to: "33101", bedrooms: 2, date: "2026-12-12" }],
    ["I need to move my 3 bedroom house from Austin, TX to Denver, CO next friday", { from: "Austin, TX", to: "Denver, CO", bedrooms: 3, date: "2026-12-04", moveType: "house" }],
    ["moveing 2 bedroms from 10001 to 33101 decmber 12", { from: "10001", to: "33101", bedrooms: 2, date: "2026-12-12" }],
    ["relocating a studio apartment 60601 -> 94103 tomorrow", { from: "60601", to: "94103", bedrooms: 1, date: "2026-11-28", moveType: "apartment" }],
    ["I want to move", {}],
    ["moving from 10001", { from: "10001" }],
  ])("create_move: %s", (text, slots) => {
    const intent = parseIntent(text, "shipper", now);
    expect(intent?.kind).toBe("create_move");
    if (intent?.kind === "create_move") expect(intent.slots).toMatchObject(slots);
  });

  it("drafts non-moving loads", () => {
    const car = parseIntent("ship a car from Dallas, TX to Denver, CO on Dec 3", "shipper", now);
    expect(car).toMatchObject({ kind: "draft_load", category: "car_or_light_truck", from: "Dallas, TX", to: "Denver, CO", date: "2026-12-03" });
    const freight = parseIntent("I need to send 4 pallets, 4,000 lbs from 75201 to 80202", "shipper", now);
    expect(freight).toMatchObject({ kind: "draft_load", category: "freight", weightLb: 4000, from: "75201", to: "80202" });
    expect(parseIntent("transport my motorcycle to Miami", "shipper", now)).toMatchObject({ kind: "draft_load", category: "motorcycle" });
  });

  it.each(["show bids on AS-7K2P9Q", "any bids?", "show my bids", "bids", "how many offers do I have on AS-7K2P9Q", "show bdis"])("show_bids: %s", (t) => {
    expect(parseIntent(t, "shipper", now)?.kind).toBe("show_bids");
  });

  it.each(["status of AS-7K2P9Q", "where is my load?", "track my shipment", "wheres my move", "AS-7K2P9Q"])("load_status: %s", (t) => {
    expect(parseIntent(t, "shipper", now)?.kind).toBe("load_status");
  });

  it.each(["find carriers for AS-7K2P9Q", "recommend movers", "which carrier is best for AS-7K2P9Q", "rank the movers"])("find_carriers: %s", (t) => {
    expect(parseIntent(t, "shipper", now)?.kind).toBe("find_carriers");
  });

  it("accept bid picks", () => {
    expect(parseIntent("accept the cheapest bid", "shipper", now)).toMatchObject({ kind: "accept_bid", pick: { cheapest: true } });
    expect(parseIntent("accept bid 2 on AS-7K2P9Q", "shipper", now)).toMatchObject({ kind: "accept_bid", publicId: "AS-7K2P9Q", pick: { rank: 2 } });
    expect(parseIntent("accept the bid from Swift Movers on AS-7K2P9Q", "shipper", now)).toMatchObject({ kind: "accept_bid", pick: { carrier: "Swift Movers" } });
    expect(parseIntent("acept the first offer", "shipper", now)).toMatchObject({ kind: "accept_bid", pick: { rank: 1 } });
  });

  it("lists loads", () => {
    expect(parseIntent("show my loads", "shipper", now)?.kind).toBe("my_loads");
  });

  it("does not give shippers carrier commands", () => {
    expect(parseIntent("assign Maria to AS-7K2P9Q", "shipper", now)?.kind).not.toBe("assign_driver");
    expect(parseIntent("bid $1200 on AS-7K2P9Q", "shipper", now)?.kind).not.toBe("place_bid");
  });
});

describe("parseIntent: carrier staff", () => {
  it.each(["owner", "dispatcher"] as const)("find loads as %s", (role) => {
    expect(parseIntent("find loads from TX to CA", role, now)).toMatchObject({ kind: "find_loads", fromState: "TX", toState: "CA" });
  });

  it("finds loads with filters and lanes", () => {
    expect(parseIntent("open loads on my lanes", "owner", now)).toMatchObject({ kind: "find_loads", myLanes: true });
    expect(parseIntent("any car loads from Texas", "owner", now)).toMatchObject({ kind: "find_loads", fromState: "TX", categories: ["car_or_light_truck"] });
    expect(parseIntent("show me the load board", "dispatcher", now)?.kind).toBe("find_loads");
    expect(parseIntent("find lods", "owner", now)?.kind).toBe("find_loads");
  });

  it.each([
    ["bid $1,200 on AS-7K2P9Q", { publicId: "AS-7K2P9Q", amount: 1200 }],
    ["place a bid of 950 dollars on as-7k2p9q", { publicId: "AS-7K2P9Q", amount: 950 }],
    ["bid on AS-7K2P9Q", { publicId: "AS-7K2P9Q" }],
    ["offer $1500 for AS-7K2P9Q pickup Dec 3 delivery Dec 6", { publicId: "AS-7K2P9Q", amount: 1500, pickupDate: "2026-12-03", deliveryDate: "2026-12-06" }],
    ["bid 1200", { amount: 1200 }],
  ])("place_bid: %s", (text, slots) => {
    const intent = parseIntent(text, "owner", now);
    expect(intent?.kind).toBe("place_bid");
    if (intent?.kind === "place_bid") expect(intent.slots).toEqual(slots);
  });

  it("lists bids", () => {
    expect(parseIntent("show my bids", "owner", now)).toMatchObject({ kind: "list_bids", filter: "active" });
    expect(parseIntent("which bids have we won", "dispatcher", now)).toMatchObject({ kind: "list_bids", filter: "won" });
    expect(parseIntent("my lost bids", "owner", now)).toMatchObject({ kind: "list_bids", filter: "closed" });
  });

  it.each([
    ["assign Maria to AS-7K2P9Q", { publicId: "AS-7K2P9Q", driver: "Maria" }],
    ["asign John Smith to AS-7K2P9Q", { publicId: "AS-7K2P9Q", driver: "John Smith" }],
    ["assign a driver to AS-7K2P9Q", { publicId: "AS-7K2P9Q" }],
    ["put Carlos on AS-7K2P9Q", { publicId: "AS-7K2P9Q", driver: "Carlos" }],
  ])("assign_driver: %s", (text, slots) => {
    const intent = parseIntent(text, "dispatcher", now);
    expect(intent?.kind).toBe("assign_driver");
    if (intent?.kind === "assign_driver") expect(intent.slots).toEqual(slots);
  });

  it.each(["available drivers", "who is free? any drivers available", "find a driver", "list my drivers"])("find_driver: %s", (t) => {
    expect(parseIntent(t, "owner", now)?.kind).toBe("find_driver");
  });
});

describe("parseIntent: driver", () => {
  it.each(["what's my next pickup?", "whats next", "my trip", "where am i going"])("next_pickup: %s", (t) => {
    expect(parseIntent(t, "driver", now)?.kind).toBe("next_pickup");
  });
  it("trip updates", () => {
    expect(parseIntent("start trip", "driver", now)).toMatchObject({ kind: "trip_update", step: "start" });
    expect(parseIntent("I'm on my way to pickup", "driver", now)).toMatchObject({ kind: "trip_update", step: "start" });
    expect(parseIntent("picked up AS-7K2P9Q", "driver", now)).toMatchObject({ kind: "trip_update", step: "picked_up", publicId: "AS-7K2P9Q" });
    expect(parseIntent("delivred", "driver", now)).toMatchObject({ kind: "trip_update", step: "delivered" });
  });
  it("location help", () => {
    expect(parseIntent("how does location sharing work", "driver", now)?.kind).toBe("share_location");
  });
  it("does not give drivers dispatcher commands", () => {
    expect(parseIntent("assign Maria to AS-7K2P9Q", "driver", now)).toBeNull();
  });
});

describe("slotUpdates", () => {
  it("reads follow-up answers for a move", () => {
    expect(slotUpdates("create_move", "Dec 14", now)).toEqual({ date: "2026-12-14" });
    expect(slotUpdates("create_move", "3", now)).toEqual({ bedrooms: 3 });
    expect(slotUpdates("create_move", "33101", now)).toEqual({ bareZip: "33101" });
    expect(slotUpdates("create_move", "from 10002", now)).toEqual({ from: "10002" });
  });
  it("reads follow-up answers for a bid", () => {
    expect(slotUpdates("place_bid", "$1,350", now)).toEqual({ amount: 1350 });
    expect(slotUpdates("place_bid", "1350", now)).toEqual({ amount: 1350 });
    expect(slotUpdates("place_bid", "pickup Dec 3, delivery Dec 6", now)).toEqual({ pickupDate: "2026-12-03", deliveryDate: "2026-12-06" });
  });
  it("reads a driver name", () => {
    expect(slotUpdates("assign_driver", "Maria Lopez", now)).toEqual({ driver: "Maria Lopez" });
  });
});

describe("built-in panel suggestions are handled by scripts", () => {
  it.each([
    ["shipper", "How are my loads doing?", "load_status"],
    ["shipper", "I need to ship my car from Dallas to Denver", "draft_load"],
    ["shipper", "What fees does AllShip charge?", "faq"],
    ["shipper", "Show me around", "tour"],
    ["shipper", "Compare the bids on AS-DEM3BD and tell me which one you'd pick.", "show_bids"],
    ["shipper", "When will AS-DEM3BD arrive?", "load_status"],
    ["shipper", "How does escrow work?", "faq"],
    ["shipper", "Roughly what does it cost to move a 2-bedroom apartment 900 miles?", "move_estimate"],
    ["driver", "What do I need to do at pickup for AS-DEM6AS?", "trip_update"],
    ["driver", "What's my next stop?", "next_pickup"],
    ["driver", "How do I confirm a delivery?", "trip_update"],
    ["driver", "Show me around", "tour"],
    ["owner", "Draft a bid on AS-DEM3BD", "place_bid"],
    ["owner", "Is AS-DEM3BD a good fit for us?", "place_bid"],
    ["owner", "Find more loads like this one", "find_loads"],
    ["owner", "Find car loads from Texas", "find_loads"],
    ["owner", "Which upcoming trips still need a driver assigned?", "assign_driver"],
    ["owner", "When do I get paid for a load?", "faq"],
  ] as const)("%s: %s", (role, text, kind) => {
    expect(parseIntent(text, role, now)?.kind).toBe(kind);
  });

  it("reads bedrooms and miles for an estimate", () => {
    expect(parseIntent("Roughly what does it cost to move a 2-bedroom apartment 900 miles?", "shipper", now)).toEqual({ kind: "move_estimate", bedrooms: 2, miles: 900 });
  });
});
