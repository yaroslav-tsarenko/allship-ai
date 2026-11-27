import { describe, expect, it } from "vitest";
import { cannedReply, fallbackReply, hiccupNote, pick } from "@/server/ai/canned";
import { parseIntent } from "@/server/ai/intents";
import type { ViewerRole } from "@/server/viewer/viewer";

const roles: ViewerRole[] = ["shipper", "owner", "dispatcher", "driver"];
const seq = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length]!;
};

describe("canned replies", () => {
  it.each([
    ["how are you?", "how_are_you"],
    ["hows it going", "how_are_you"],
    ["are you a bot?", "who_are_you"],
    ["who are you", "who_are_you"],
    ["thanks!", "thanks"],
    ["thank you", "thanks"],
    ["bye", "bye"],
    ["ok", "ack"],
    ["cool", "ack"],
    ["I want to talk to a human", "human"],
    ["this is not working", "frustrated"],
    ["tell me a joke", "joke"],
    ["how much does a move cost", "price_general"],
    ["how long does delivery take", "how_long"],
  ])("%s → %s", (text, topic) => {
    expect(cannedReply(text, "shipper", "Sam")?.topic).toBe(topic);
  });

  it("has several different wordings per topic", () => {
    const seen = new Set<string>();
    for (const r of [0, 0.3, 0.6, 0.95]) seen.add(cannedReply("how are you", "shipper", "Sam", () => r)!.text);
    expect(seen.size).toBeGreaterThanOrEqual(3);
  });

  it("fills in the user's name", () => {
    expect(cannedReply("thanks", "owner", "Maria", () => 0)!.text).toContain("Maria");
  });

  it("answers price questions differently per role", () => {
    expect(cannedReply("how much does it cost", "shipper", "Sam", () => 0)!.text).toMatch(/bedrooms|route/);
    expect(cannedReply("how much does it cost", "owner", "Sam", () => 0)!.text).toMatch(/bid/);
  });

  it("returns null for things it doesn't know", () => {
    expect(cannedReply("compare enclosed vs open trailers for a 1967 Mustang", "shipper", "Sam")).toBeNull();
  });
});

describe("fallback", () => {
  it.each(roles)("always has an answer and suggestions for %s", (role) => {
    for (const r of [0, 0.5, 0.99]) {
      const reply = fallbackReply(role, "Sam", () => r);
      expect(reply.text.length).toBeGreaterThan(40);
      expect(reply.replies.length).toBeGreaterThan(0);
    }
  });

  it("varies its wording", () => {
    const texts = new Set([0, 0.25, 0.5, 0.75, 0.99].map((r) => fallbackReply("shipper", "Sam", seq(r, r)).text));
    expect(texts.size).toBeGreaterThanOrEqual(3);
  });

  it("explains a cut-off answer", () => {
    expect(hiccupNote(() => 0)).toContain("ask again");
  });

  it("pick stays in range", () => {
    expect(pick([1, 2, 3], () => 0.9999999)).toBe(3);
    expect(pick([1, 2, 3], () => 0)).toBe(1);
  });
});

describe("status phrasings route to load status", () => {
  it.each(["how is my move going?", "hows my shipment coming along", "any updates?", "any news on my order", "when will my stuff arrive", "is my car on the way", "update on AS-7K2P9Q", "what's happening with my move"])("%s", (text) => {
    expect(parseIntent(text, "shipper")?.kind).toBe("load_status");
  });
});
