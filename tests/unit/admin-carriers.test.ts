import { describe, expect, it } from "vitest";
import { carrierSlug, createCarrierSchema, deletionBlockers, dollarsToCents, normalizeWebsite, parseList, updateCarrierSchema } from "@/features/admin/carrier-schema";

const company = {
  legalName: "Reyes Hauling LLC",
  dbaName: "",
  usdotNumber: "3912204",
  mcNumber: "MC-1290033",
  phone: "(555) 201-3344",
  website: "reyeshauling.com",
  yearsInBusiness: 12,
  serviceStates: ["TX", "OK"],
  categories: ["local_moving", "long_distance_moving"],
  equipment: ["26 ft box truck"],
  about: "",
  instantQuotes: true,
  instantQuoteMinMiles: 0,
  instantQuoteMaxMiles: 3500,
  hidden: false,
};

const create = {
  ...company,
  fmcsaStatus: "manual_review",
  ownerFirstName: "Dana",
  ownerLastName: "Reyes",
  ownerEmail: " Dana@Example.com ",
  ownerPhone: "",
  sendSignInLink: true,
};

describe("parseList", () => {
  it("splits on commas and newlines, trims and dedupes case-insensitively", () => {
    expect(parseList(" Box truck, liftgate\nbox  TRUCK,, dollies ")).toEqual(["Box truck", "liftgate", "dollies"]);
  });

  it("caps the number of items", () => {
    expect(parseList("a,b,c,d", 2)).toEqual(["a", "b"]);
  });

  it("returns an empty list for blank input", () => {
    expect(parseList("  ,\n ")).toEqual([]);
  });
});

describe("normalizeWebsite", () => {
  it("adds https and drops the trailing slash", () => {
    expect(normalizeWebsite("example.com/")).toBe("https://example.com");
  });

  it("keeps an explicit scheme and path", () => {
    expect(normalizeWebsite("http://example.com/about")).toBe("http://example.com/about");
  });

  it("returns null for empty and undefined for invalid input", () => {
    expect(normalizeWebsite("  ")).toBeNull();
    expect(normalizeWebsite("not a site")).toBeUndefined();
    expect(normalizeWebsite("localhost")).toBeUndefined();
  });
});

describe("carrierSlug", () => {
  it("builds a slug from the name and a short suffix", () => {
    expect(carrierSlug("Reyes Hauling, LLC", "3f2a9c1e-77aa-4bbb-8ccc-000000000000")).toBe("reyes-hauling-llc-3f2a9c1e");
  });

  it("falls back when the name has no usable characters", () => {
    expect(carrierSlug("!!!", "abc")).toBe("carrier-abc");
  });
});

describe("dollarsToCents", () => {
  it("parses dollar strings", () => {
    expect(dollarsToCents("$1,234.567")).toBe(123457);
    expect(dollarsToCents("")).toBe(0);
    expect(dollarsToCents("abc")).toBe(0);
  });
});

describe("deletionBlockers", () => {
  it("is empty when the carrier has no activity", () => {
    expect(deletionBlockers({ bids: 0, loads: 0, payments: 0, payouts: 0 })).toEqual([]);
  });

  it("lists every kind of activity with counts", () => {
    expect(deletionBlockers({ bids: 1, loads: 2, payments: 0, payouts: 1 })).toEqual(["1 bid", "2 loads", "1 payout"]);
  });
});

describe("createCarrierSchema", () => {
  it("normalizes the owner email, MC number and website", () => {
    const out = createCarrierSchema.parse(create);
    expect(out.ownerEmail).toBe("dana@example.com");
    expect(out.mcNumber).toBe("1290033");
    expect(out.website).toBe("https://reyeshauling.com");
  });

  it("allows an empty USDOT and website", () => {
    const out = createCarrierSchema.parse({ ...create, usdotNumber: "", website: "" });
    expect(out.usdotNumber).toBe("");
    expect(out.website).toBeNull();
  });

  it("rejects a maximum distance below the minimum", () => {
    const res = createCarrierSchema.safeParse({ ...create, instantQuoteMinMiles: 500, instantQuoteMaxMiles: 100 });
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]?.path).toEqual(["instantQuoteMaxMiles"]);
  });

  it("rejects statuses an admin can't create with", () => {
    expect(createCarrierSchema.safeParse({ ...create, fmcsaStatus: "failed" }).success).toBe(false);
  });

  it("rejects unknown categories and bad states", () => {
    expect(createCarrierSchema.safeParse({ ...create, categories: ["spaceships"] }).success).toBe(false);
    expect(createCarrierSchema.safeParse({ ...create, serviceStates: ["Texas"] }).success).toBe(false);
  });
});

describe("updateCarrierSchema", () => {
  it("accepts any FMCSA status and rate tiers", () => {
    const res = updateCarrierSchema.safeParse({ orgId: "org_1", ...company, fmcsaStatus: "failed", tiers: [{ fromMiles: 0, toMiles: 499, ratePerCuFtCents: 450 }] });
    expect(res.success).toBe(true);
  });

  it("rejects a zero rate", () => {
    expect(updateCarrierSchema.safeParse({ orgId: "org_1", ...company, fmcsaStatus: "verified", tiers: [{ fromMiles: 0, toMiles: 10, ratePerCuFtCents: 0 }] }).success).toBe(false);
  });
});
