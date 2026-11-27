import { describe, expect, it } from "vitest";
import { batchAllowance, filterAudience, parseEmailList, type AudienceCandidate } from "@/lib/broadcast-audience";

describe("parseEmailList", () => {
  it("accepts newlines, commas and semicolons, normalizes and dedupes", () => {
    const { valid, invalid } = parseEmailList("Ana@Example.com, bob@example.org;\n<carl@example.net>\nana@example.com\n\nnot-an-email\nx@y");
    expect(valid).toEqual(["ana@example.com", "bob@example.org", "carl@example.net"]);
    expect(invalid).toEqual(["not-an-email", "x@y"]);
  });

  it("returns nothing for blank input", () => {
    expect(parseEmailList("  \n , ")).toEqual({ valid: [], invalid: [] });
  });
});

describe("filterAudience", () => {
  const base = (email: string, extra: Partial<AudienceCandidate> = {}): AudienceCandidate => ({ email, userId: null, firstName: null, ...extra });
  const none = { suppressed: new Set<string>(), optedOutUserIds: new Set<string>() };

  it("keeps eligible recipients with their names", () => {
    const { recipients, excluded } = filterAudience([base("Ana@Example.com", { userId: "u1", firstName: "Ana" })], none);
    expect(recipients).toEqual([{ email: "ana@example.com", userId: "u1", firstName: "Ana" }]);
    expect(Object.values(excluded).every((n) => n === 0)).toBe(true);
  });

  it("excludes hidden showcase users, banned and deleted accounts", () => {
    const { recipients, excluded } = filterAudience(
      [base("demo@example.com", { userId: "d", hidden: true }), base("bad@example.com", { userId: "b", banned: true }), base("deleted-abc@deleted.allship.invalid", { userId: "x" }), base("ok@example.com")],
      none,
    );
    expect(recipients.map((r) => r.email)).toEqual(["ok@example.com"]);
    expect(excluded).toMatchObject({ hidden: 1, banned: 1, deleted: 1 });
  });

  it("excludes hidden users matched by email for subscriber and custom lists", () => {
    const { recipients, excluded } = filterAudience([base("demo@example.com"), base("real@example.com")], { ...none, hiddenEmails: new Set(["demo@example.com"]) });
    expect(recipients.map((r) => r.email)).toEqual(["real@example.com"]);
    expect(excluded.hidden).toBe(1);
  });

  it("excludes suppressed addresses and users who turned off marketing", () => {
    const { recipients, excluded } = filterAudience([base("unsub@example.com"), base("muted@example.com", { userId: "m" }), base("keep@example.com", { userId: "k" })], {
      suppressed: new Set(["unsub@example.com"]),
      optedOutUserIds: new Set(["m"]),
    });
    expect(recipients.map((r) => r.email)).toEqual(["keep@example.com"]);
    expect(excluded).toMatchObject({ suppressed: 1, opted_out: 1 });
  });

  it("matches suppressions case-insensitively and drops duplicates and invalid addresses", () => {
    const { recipients, excluded } = filterAudience([base("A@Example.com"), base("a@example.com"), base("UNSUB@example.com"), base("nope")], { ...none, suppressed: new Set(["unsub@example.com"]) });
    expect(recipients.map((r) => r.email)).toEqual(["a@example.com"]);
    expect(excluded).toMatchObject({ duplicate: 1, suppressed: 1, invalid: 1 });
  });
});

describe("batchAllowance", () => {
  it("sends a full batch while under the daily cap", () => {
    expect(batchAllowance({ batchSize: 40, dailyCap: 1500, sentLast24h: 0 })).toBe(40);
  });
  it("shrinks the last batch to the remaining cap", () => {
    expect(batchAllowance({ batchSize: 40, dailyCap: 1500, sentLast24h: 1490 })).toBe(10);
  });
  it("stops at or past the cap", () => {
    expect(batchAllowance({ batchSize: 40, dailyCap: 1500, sentLast24h: 1500 })).toBe(0);
    expect(batchAllowance({ batchSize: 40, dailyCap: 1500, sentLast24h: 1700 })).toBe(0);
  });
});
